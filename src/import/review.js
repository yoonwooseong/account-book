// B-012 검토 화면의 상태 계산 (순수 함수). 후보[] → 검토 행[] · 중복 의심 · 취소 원거래 · 요약 · 저장 목록.
import { TYPES, MEMBERS, isValidDate, MAX_AMOUNT } from '../model.js';
import { normalizeMerchant, makeImportKey, dayDiff } from './normalize.js';
import { suggestCategory } from './suggest.js';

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

/** 같은 금액 + 날짜 차이 ≤ 1일 + 정규화 가맹점명 포함 관계 */
function sameish(a, b) {
  return a.amount === b.amount && dayDiff(a.date, b.date) <= 1 && merchantMatch(a.merchant, b.merchant);
}

/** 기존 거래(삭제 제외) 중 취소 문자의 원거래 후보: 같은 금액·가맹점, 취소일 이전·가까운 날짜 우선 */
export function findCancelOriginal(c, existing) {
  if (c.amount == null) return null;
  let best = null;
  for (const t of existing) {
    if (t.deleted || t.type !== 'expense' || t.amount !== c.amount || !merchantMatch(c.merchant, t.memo || '')) continue;
    if (!normalizeMerchant(t.memo || '') || !normalizeMerchant(c.merchant)) continue;
    if (c.date && t.date > c.date) continue;
    const d = c.date ? dayDiff(c.date, t.date) : 0;
    if (!best || d < best.d) best = { t, d };
  }
  return best ? best.t : null;
}

/**
 * 중복 의심 판정. 기존 거래(삭제 제외) 또는 같은 묶음 앞쪽 후보와
 * (같은 금액 + 날짜 ±1일 + 가맹점 포함 관계) 이거나 importKey 가 같으면 duplicate.
 * 취소 문자는 원거래와 금액·가맹점이 같아 항상 걸리므로 제외한다(대신 '원거래 삭제' 버튼).
 */
export function markDuplicates(cands, existing) {
  const live = existing.filter((t) => !t.deleted);
  const keys = new Set(live.map((t) => t.importKey).filter(Boolean));
  const prev = [];
  for (const c of cands) {
    if (c.amount == null || !c.date || c.flags.includes('cancel')) continue;
    const key = makeImportKey(c.date, c.amount, c.merchant);
    const hit = keys.has(key)
      || live.some((t) => t.amount === c.amount && dayDiff(t.date, c.date) <= 1 && merchantMatch(c.merchant, t.memo || ''))
      || prev.some((p) => sameish(p, c));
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
  const cands = candidates.map((c) => ({ ...c, flags: [...(c.flags || [])] }));
  markDuplicates(cands, existing);
  const live = existing.filter((t) => !t.deleted);
  return cands.map((c, i) => {
    const type = TYPES.includes(c.type) ? c.type : 'expense';
    const sug = suggestCategory(settings, c.merchant, type, c.aiCategory || null);
    const cat = catInfo(settings, sug.category);
    const row = {
      key: `r${i}`,
      date: c.date && isValidDate(c.date) ? c.date : '',
      amount: Number.isInteger(c.amount) && c.amount >= 1 && c.amount <= MAX_AMOUNT ? c.amount : null,
      merchant: String(c.merchant || '').slice(0, 100),
      type,
      category: sug.category,
      suggested: sug.category,
      suggestedType: type,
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
      const o = findCancelOriginal({ ...c, amount: row.amount, date: row.date }, live);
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

/** 행의 type 이 바뀌면 추천 카테고리를 다시 계산 */
export function retypeRow(row, type, settings) {
  row.type = type;
  const sug = suggestCategory(settings, row.merchant, type, row.aiCategory);
  row.category = sug.category;
  row.suggested = sug.category;
  row.suggestedType = type;
  const cat = catInfo(settings, row.category);
  row.fixed = cat ? !!cat.fixedDefault : false;
}

export function setRowCategory(row, id, settings) {
  row.category = id;
  const cat = catInfo(settings, id);
  row.fixed = cat ? !!cat.fixedDefault : false;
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
 * 저장 목록 { items, learn }
 * items: store.saveImported 입력, learn: 사용자가 추천과 다른 카테고리를 고른 가맹점 → 규칙
 */
export function rowsToSave(rows) {
  const items = [];
  const learn = [];
  for (const r of rows) {
    if (!r.checked || !canCheck(r)) continue;
    items.push({
      date: r.date,
      type: r.type,
      amount: r.amount,
      category: r.category,
      member: r.member,
      memo: r.merchant.trim().slice(0, 100),
      fixed: !!r.fixed,
      importKey: makeImportKey(r.date, r.amount, r.merchant),
    });
    if (normalizeMerchant(r.merchant) && (r.category !== r.suggested || r.type !== r.suggestedType)) {
      learn.push({ merchant: r.merchant, type: r.type, category: r.category });
    }
  }
  return { items, learn };
}
