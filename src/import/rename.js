// B-042 거래처 이름 바꾸기 (순수 함수). settings.renames 의 검증·조회·갱신·병합과 거래의 원래 이름 (data-schema §2, §6.5)
import { MEMO_MAX, isIsoTime, laterThan } from '../model.js';
import { normalizeMerchant, renameKey, cleanName } from './normalize.js';
import { capRules, pickRule } from './suggest.js';

const isText = (s) => typeof s === 'string' && s.length > 0 && s.length <= MEMO_MAX && s === cleanName(s);
const KEY_MAX = 300; // 전각 정리로 원래 이름(100자)보다 길어질 수 있다
const isKey = (s) => typeof s === 'string' && s.length > 0 && s.length <= KEY_MAX && renameKey(s) === s;

/** 형식·길이가 맞는 규칙인가 (원격·백업에서 온 값은 신뢰하지 않음). 툼스톤은 to 가 없다 */
function isRename(r) {
  return !!r && typeof r === 'object' && isKey(r.from)
    && isIsoTime(r.updatedAt) && Number.isFinite(Date.parse(r.updatedAt))
    && (r.deleted === true || isText(r.to));
}

const valid = (list) => (Array.isArray(list) ? list.filter(isRename) : []);
const isShownName = (r) => isText(r.name) && renameKey(r.name) === r.from;

/** 쓰는 규칙 [{ from, name(화면에 보일 원래 이름), to }], 최근에 바꾼 순 */
export function listRenames(settings) {
  return valid(settings && settings.renames)
    .filter((r) => !r.deleted)
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0))
    .map((r) => ({ from: r.from, name: isShownName(r) ? r.name : r.from, to: r.to }));
}

/** 키(renameKey)가 완전히 같은 규칙의 새 이름. 없으면 null. 결과를 다시 찾지 않으므로 연쇄·순환 규칙도 한 번만 적용된다 */
export function findRename(settings, merchant) {
  const from = renameKey(merchant);
  const r = from ? valid(settings && settings.renames).find((x) => x.from === from && !x.deleted) : null;
  return r ? r.to : null;
}

/**
 * changes = [{ original, name }] — name 이 null 이면 규칙 삭제(툼스톤).
 * 반환: 새 renames 배열 (바뀐 게 없으면 null)
 */
export function upsertRenames(renames, changes, { me, now }) {
  const list = valid(renames);
  let changed = false;
  for (const c of changes) {
    const from = renameKey(c.original);
    const i = list.findIndex((r) => r.from === from);
    const cur = i >= 0 ? list[i] : null;
    const live = !!cur && !cur.deleted;
    if (c.name == null ? !live : live && cur.to === c.name) continue;
    const stamp = { updatedAt: laterThan(cur && cur.updatedAt, now), updatedBy: me };
    const next = c.name == null
      ? { from, deleted: true, ...stamp }
      : { from, name: cleanName(c.original), to: c.name, ...stamp };
    if (!isRename(next)) continue;
    if (cur) list[i] = next;
    else list.push(next);
    changed = true;
  }
  return changed ? capRules(list) : null;
}

/** 두 폰의 규칙 합치기. 키 = from, 같은 키는 학습 규칙과 같은 기준(pickRule). 형식이 틀린 항목은 버린다 */
export function mergeRenames(local, remote) {
  const out = new Map();
  for (const r of [...valid(remote), ...valid(local)]) {
    out.set(r.from, out.has(r.from) ? pickRule(r, out.get(r.from)) : r);
  }
  return capRules([...out.values()]);
}

/** 이름 칸을 prev(원래 이름 또는 지금 규칙의 새 이름) → value 로 고쳤을 때 기억할 변경 { original, name, prev }. 바꾸지 않았거나 비웠거나 원래 이름을 모르면 null */
export function renameChange(original, prev, value) {
  const name = cleanName(value);
  if (!name || name === prev || !renameKey(original)) return null;
  return { original, name: name === original ? null : name, prev };
}

// ---------- 거래의 원래 이름 ----------

/** importKey 의 가맹점 부분(정규화된 이름). 직접 입력한 거래는 '' */
export function keyMerchant(t) {
  return typeof t.importKey === 'string' ? t.importKey.split('|').slice(2).join('|') : '';
}

export function storedOriginal(t) {
  return typeof t.importName === 'string' ? cleanName(t.importName.slice(0, MEMO_MAX)) : '';
}

/** 불러온 거래의 원래 이름. 0.5.0 이하에서 저장해 importName 이 없으면 importKey 로 알아낸다. 직접 입력한 거래는 '' */
export function originalName(t) {
  const stored = storedOriginal(t);
  if (stored) return stored;
  const key = keyMerchant(t);
  return key && normalizeMerchant(t.memo) === key ? t.memo : key;
}

/**
 * 과거 내역 중 함께 바꿀 거래 Map(거래 → 새 이름). renames = [{ original, name, prev }], skip = 제외할 거래 id
 * 글자 그대로 비교한다(앞뒤 공백 제외). 애매하면 바꾸지 않는다.
 * - 불러온 거래: 같은 가게(renameKey)이고 메모가 아직 원래 이름이거나 직전 규칙의 이름(prev)
 * - 직접 입력한 거래: 메모가 원래 이름과 같음
 */
export function renameTargets(transactions, renames, skip = []) {
  const list = renames.filter((r) => r.name).map((r) => ({ ...r, key: renameKey(r.original) }));
  const skipped = new Set(skip);
  const out = new Map();
  for (const t of transactions) {
    const memo = String(t.memo || '').trim();
    if (t.deleted || !memo || skipped.has(t.id)) continue;
    const original = originalName(t).trim();
    const key = renameKey(original);
    const r = list.find((x) => (original ? key === x.key && (memo === original || memo === x.prev) : memo === x.original));
    if (r && r.name !== memo) out.set(t, r.name);
  }
  return out;
}

/**
 * 카테고리를 함께 바꿀 거래 Map(거래 → 새 카테고리). cats = [{ names, type, from: [고치기 전 카테고리], to }]
 * 지금 보이는 이름(메모)과 구분이 같고, 카테고리가 고치기 전 값 그대로인 것만. 따로 고쳐 둔 거래는 건드리지 않는다.
 */
export function categoryTargets(transactions, cats, skip = []) {
  const list = cats.map((c) => ({ ...c, keys: new Set(c.names.map(renameKey).filter(Boolean)) }));
  const skipped = new Set(skip);
  const out = new Map();
  for (const t of transactions) {
    if (t.deleted || skipped.has(t.id)) continue;
    const key = renameKey(t.memo);
    const c = key && list.find((x) => x.type === t.type && x.keys.has(key) && x.from.includes(t.category));
    if (c && c.to !== t.category) out.set(t, c.to);
  }
  return out;
}
