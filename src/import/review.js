// B-012 검토 화면의 상태 계산 (순수 함수). 후보[] → 검토 행[] · 중복 의심 · 취소 원거래 · 요약 · 저장 목록.
import { TYPES, MEMBERS, isValidDate, MAX_AMOUNT } from '../model.js';
import { normalizeMerchant, renameKey, cleanName, makeImportKey, dayDiff } from './normalize.js';
import { suggestCategory, ETC_CATEGORY } from './suggest.js';
import { findRename, renameChange, keyMerchant, storedOriginal } from './rename.js';

export const FLAG_LABEL = {
  duplicate: '중복 의심',
  cancel: '취소',
  transfer: '이체 의심',
  card_bill: '카드대금',
  foreign: '외화',
  uncertain: '확인 필요',
};
export const FLAG_ORDER = ['duplicate', 'cancel', 'transfer', 'card_bill', 'foreign', 'uncertain'];

const merchantMatch = (a, b) => {
  const x = normalizeMerchant(a);
  const y = normalizeMerchant(b);
  return x.includes(y) || y.includes(x); // 한쪽이 비어 있으면 포함으로 본다(보수적으로 중복 의심)
};

/** 같은 금액 + 날짜 차이 ≤ 1일 + 정규화 가맹점명(원래 이름 또는 바뀐 이름) 포함 관계 */
function sameish(a, b) {
  return a.amount === b.amount && dayDiff(a.date, b.date) <= 1
    && (merchantMatch(a.merchant, b.merchant) || merchantMatch(a.shown || a.merchant, b.shown || b.merchant));
}

/**
 * 후보와 저장된 거래에서 서로 비교할 이름 쌍. 원래 이름끼리가 먼저, 그다음 저장된 메모와 후보의 원래 이름·바뀐 이름.
 * 같은 결제가 다른 이름(사진 오인식, 문자)으로 다시 들어와도 잡기 위해 넓게 본다.
 */
function namePairs(c, t, settings) {
  const original = storedOriginal(t) || keyMerchant(t);
  const memo = t.memo || '';
  const pairs = original ? [[c.merchant, original]] : [];
  pairs.push([c.merchant, memo]);
  if (c.shown) pairs.push([c.shown, memo]);
  const renamed = original && settings ? findRename(settings, original) : null; // 저장 뒤 메모를 따로 적은 거래
  if (renamed) pairs.push([c.merchant, renamed]);
  return pairs;
}

/** 기존 거래(삭제 제외) 중 취소 문자의 원거래 후보: 같은 금액·가맹점, 취소일 이전. 원래 이름이 맞는 거래, 가까운 날짜 우선 */
export function findCancelOriginal(c, existing, settings = null) {
  if (c.amount == null) return null;
  let best = null;
  for (const t of existing) {
    if (t.deleted || t.type !== 'expense' || t.amount !== c.amount) continue;
    const rank = namePairs(c, t, settings).findIndex(([a, b]) => normalizeMerchant(a) && normalizeMerchant(b) && merchantMatch(a, b));
    if (rank < 0) continue;
    if (c.date && t.date > c.date) continue;
    const d = c.date ? dayDiff(c.date, t.date) : 0;
    const other = rank > 0 ? 1 : 0;
    if (!best || other < best.other || (other === best.other && d < best.d)) best = { t, d, other };
  }
  return best ? best.t : null;
}

/**
 * 중복 의심 판정. 기존 거래(삭제 제외) 또는 같은 묶음 앞쪽 후보와
 * (같은 금액 + 날짜 ±1일 + 가맹점 포함 관계) 이거나 importKey 가 같으면 duplicate.
 * 취소 문자는 원거래와 금액·가맹점이 같아 항상 걸리므로 제외한다(대신 '원거래 삭제' 버튼).
 */
export function markDuplicates(cands, existing, settings = null) {
  const live = existing.filter((t) => !t.deleted);
  const keys = new Set(live.map((t) => t.importKey).filter(Boolean));
  const prev = [];
  for (const c of cands) {
    if (c.amount == null || !c.date || c.flags.includes('cancel')) continue;
    const key = makeImportKey(c.date, c.amount, c.merchant);
    const hit = keys.has(key)
      || live.some((t) => t.amount === c.amount && dayDiff(t.date, c.date) <= 1 && namePairs(c, t, settings).some(([a, b]) => merchantMatch(a, b)))
      || prev.some((p) => !(c.list && p.list === c.list) && sameish(p, c)); // 이어 붙인 한 목록 안에서는 이미 다른 줄로 구분했다
    if (hit && !c.flags.includes('duplicate')) c.flags.push('duplicate');
    prev.push(c);
  }
  return cands;
}

function catInfo(settings, id) {
  return (settings.categories || []).find((c) => c.id === id) || null;
}

/**
 * 후보 → 검토 행. opts: { settings, existing(거래 전체, 툼스톤 포함 가능), me }
 * 라벨이 붙은 행·금액/날짜가 빈 행은 기본 체크 해제. member 기본 = me, fixed 기본 = 카테고리 fixedDefault.
 */
export function buildReviewRows(candidates, { settings, existing = [], me }) {
  const cands = candidates.map((c) => {
    const merchant = cleanName(cleanName(c.merchant).slice(0, 100));
    return { ...c, merchant, shown: findRename(settings, merchant), flags: [...(c.flags || [])] };
  });
  markDuplicates(cands, existing, settings);
  const live = existing.filter((t) => !t.deleted);
  return cands.map((c, i) => {
    const type = TYPES.includes(c.type) ? c.type : 'expense';
    const sug = suggestFor(settings, c.merchant, c.shown, type, c.aiCategory || null);
    const cat = catInfo(settings, sug.category);
    const row = {
      key: `r${i}`,
      date: c.date && isValidDate(c.date) ? c.date : '',
      amount: Number.isInteger(c.amount) && c.amount >= 1 && c.amount <= MAX_AMOUNT ? c.amount : null,
      merchant: c.shown || c.merchant,
      shown: c.shown || c.merchant, // 처음 보여 준 이름. 저장할 때 이 값과 다르면 사용자가 바꾼 것
      original: c.merchant,
      type,
      category: sug.category,
      suggested: sug.category,
      suggestedType: type,
      suggestedBy: sug.source,
      first: { category: sug.category, type }, // 처음 추천한 값. 지난 내역을 함께 바꿀 때 고치기 전 카테고리로 쓴다
      aiCategory: c.aiCategory || null,
      member: MEMBERS.includes(me) ? me : 'joint',
      fixed: cat ? !!cat.fixedDefault : false,
      kind: c.kind || 'other',
      flags: FLAG_ORDER.filter((f) => c.flags.includes(f)),
      raw: String(c.raw || ''),
      cancelOriginal: null,
      checked: false,
    };
    if (row.flags.includes('cancel')) {
      const o = findCancelOriginal({ ...c, amount: row.amount, date: row.date }, live, settings);
      row.cancelOriginal = o ? { id: o.id, date: o.date, amount: o.amount, memo: o.memo || '' } : null;
    }
    row.checked = row.flags.length === 0 && canCheck(row);
    return row;
  });
}

/**
 * 저장 가능한 값인가 (금액·날짜가 채워져 있어야 체크할 수 있음).
 * 취소 문자 행은 저장하면 양수 지출로 더해지므로 체크 불가 — 원거래 삭제로 처리 (Sprint 3 리뷰 🟢-3)
 */
export function canCheck(row) {
  if (Array.isArray(row.flags) && row.flags.includes('cancel')) return false;
  return Number.isInteger(row.amount) && row.amount >= 1 && row.amount <= MAX_AMOUNT && isValidDate(row.date);
}

/** 카테고리를 배우고 찾는 이름 = 원래 이름 (인식한 이름이 없으면 입력한 이름) */
const learnName = (row) => (renameKey(row.original) ? row.original : row.merchant);

/** 원래 이름으로 추천하고, 기타뿐이면 바꾼 이름으로 한 번 더 찾는다 ('가나상사' 는 몰라도 '구내식당' 은 외식) */
function suggestFor(settings, original, name, type, aiCategory) {
  const sug = suggestCategory(settings, original, type, aiCategory);
  if (sug.source !== 'etc' || !name || name === original) return sug;
  const byName = suggestCategory(settings, name, type);
  return byName.source === 'etc' ? sug : byName;
}

function applySuggestion(row, settings) {
  const sug = suggestFor(settings, learnName(row), cleanName(row.merchant), row.type, row.aiCategory);
  setRowCategory(row, sug.category, settings);
  row.suggested = sug.category;
  row.suggestedBy = sug.source;
}

/**
 * 검토 화면에서 row 의 이름을 다 고친 뒤: 같은 가게의 손대지 않은 행도 같은 이름으로 바꾸고,
 * 카테고리를 직접 고르지 않은 행은 다시 추천한다. 반환: 화면을 갱신할 행
 */
export function renameRow(rows, row, settings) {
  const key = renameKey(row.original);
  const name = cleanName(row.merchant);
  const same = !key || !name ? [] : rows.filter((r) => r !== row && renameKey(r.original) === key
    && (r.merchant === r.shown || r.merchant === r.followed));
  for (const r of same) { r.merchant = name; r.followed = name; }
  const out = [row, ...same];
  for (const r of out) if (r.category === r.suggested && r.type === r.suggestedType) applySuggestion(r, settings);
  return out;
}

/** 행의 type 이 바뀌면 추천 카테고리를 다시 계산 */
export function retypeRow(row, type, settings) {
  row.type = type;
  row.suggestedType = type;
  row.picked = false; // 카테고리를 다시 고르게 되므로 따라간 표시도 지운다
  row.followedCat = false;
  applySuggestion(row, settings);
}

export function setRowCategory(row, id, settings) {
  row.category = id;
  const cat = catInfo(settings, id);
  row.fixed = cat ? !!cat.fixedDefault : false;
}

/**
 * 카테고리를 직접 골랐을 때: 이름이 같고 아직 직접 고르지 않은 행도 따라간다(follow). 반환: 따라간 행
 * 따라간 행을 다시 고치면 그 행만의 예외로 보고 다른 행에 퍼뜨리지 않으며, 규칙으로 배우지도 않는다.
 */
export function pickCategory(rows, row, id, settings, follow = true) {
  setRowCategory(row, id, settings);
  row.picked = true;
  const key = renameKey(row.merchant);
  if (!follow || row.followedCat || !key) return [];
  const same = rows.filter((r) => r !== row && !r.picked && r.type === row.type && r.category !== id
    && !r.flags.includes('cancel') && renameKey(r.merchant) === key);
  for (const r of same) { setRowCategory(r, id, settings); r.followedCat = true; }
  return same;
}

/** 상단 요약 { total, selected, expense, income, saving } */
export function selectionSummary(rows) {
  const s = { total: rows.length, selected: 0, expense: 0, income: 0, saving: 0 };
  for (const r of rows) {
    if (!r.checked || !canCheck(r)) continue;
    s.selected += 1;
    s[r.type] += r.amount;
  }
  return s;
}

/**
 * 저장 목록 { items, learn, renames, cats }
 * items: store.saveImported 입력, learn: 사용자가 추천과 다른 카테고리를 고른 가맹점 → 규칙
 * cats: [{ original, names, type, from, to }] 카테고리가 처음 추천과 달라진 이름 → 지난 내역도 함께 바꿀지 묻는 데 쓴다
 * renames: [{ original, name, prev }] 사용자가 이름을 바꾼 가맹점(name null = 원래 이름으로 되돌림). 같은 가맹점은 마지막 것
 */
export function rowsToSave(rows) {
  const items = [];
  const learn = [];
  const kept = []; // 이름만 바꾼 행의 카테고리. 직접 고른 카테고리(learn)가 이기도록 뒤에 둔다
  const renames = new Map();
  const cats = new Map();
  for (const r of rows) {
    if (!r.checked || !canCheck(r)) continue;
    items.push({
      date: r.date,
      type: r.type,
      amount: r.amount,
      category: r.category,
      member: r.member,
      memo: cleanName(r.merchant).slice(0, 100),
      fixed: !!r.fixed,
      importKey: makeImportKey(r.date, r.amount, learnName(r)),
      importName: r.original,
    });
    const change = renameChange(r.original, r.shown, r.merchant);
    if (change) renames.set(renameKey(r.original), change);
    if (r.followedCat && r.picked) continue; // 이 행만의 예외
    if (r.category !== r.first.category && r.type === r.first.type && renameKey(r.merchant)) {
      const k = [r.type, renameKey(r.merchant), renameKey(r.original), renameKey(r.shown)].join('\u0000');
      const from = cats.has(k) ? cats.get(k).from : []; // 같은 이름이어도 행마다 첫 추천이 다를 수 있다
      cats.set(k, {
        original: r.original, names: [cleanName(r.merchant), r.shown], type: r.type, from: [...new Set([...from, r.first.category, r.suggested])], to: r.category,
      });
    }
    const entry = { merchant: learnName(r), type: r.type, category: r.category };
    const renamed = change ? !!change.name : r.shown !== r.original;
    if (r.category !== r.suggested || r.type !== r.suggestedType) learn.push({ ...entry, exact: renamed });
    else if (change && change.name && r.suggestedBy !== 'etc' && r.category !== ETC_CATEGORY[r.type]) kept.push({ ...entry, exact: true, keep: true });
  }
  return { items, learn: [...learn, ...kept], renames: [...renames.values()], cats: [...cats.values()] };
}
