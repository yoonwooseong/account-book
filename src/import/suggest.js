// B-014 가맹점 → 카테고리 추천 · 학습 규칙 (순수 함수).
// 우선순위: ① settings.rules(학습) ② AI 추천 ③ 기본 사전 ④ type 별 기타
import { TYPES, isIsoTime } from '../model.js';
import { normalizeMerchant, renameKey } from './normalize.js';
import { MERCHANT_DICTIONARY } from './dictionary.js';

export const RULES_MAX = 500;
export const ETC_CATEGORY = { expense: 'expense_etc', income: 'income_etc', saving: 'saving_etc' };

const DICT = MERCHANT_DICTIONARY.map(([kw, cat]) => {
  const k = normalizeMerchant(kw);
  return { k, cat, prefix: /^[a-z0-9]{1,3}$/.test(k) };
});

function categoryOk(settings, id, type) {
  return (settings.categories || []).some((c) => c.id === id && c.type === type && !c.hidden);
}

/** 형식이 맞는 규칙만 (원격·백업에서 온 값은 신뢰하지 않음) */
export function validRules(settings) {
  const list = Array.isArray(settings && settings.rules) ? settings.rules : [];
  return list.filter((r) => r && typeof r === 'object' && !r.deleted && typeof r.match === 'string' && r.match
    && TYPES.includes(r.type) && typeof r.category === 'string' && r.category);
}

/** 이 가맹점에 적용할 규칙: exact 규칙(renameKey 가 완전히 같음)이 먼저, 없으면 정규화 가맹점명이 포함하는 가장 긴 match */
function pickMatch(rules, merchant, type) {
  const norm = normalizeMerchant(merchant);
  const key = renameKey(merchant);
  let best = null;
  for (const r of rules) {
    if (r.type !== type) continue;
    if (r.exact === true) {
      if (key && r.match === key) return r;
    } else if (norm.includes(r.match) && (!best || r.match.length > best.match.length)) best = r;
  }
  return best;
}

export function matchRule(settings, merchant, type) {
  return pickMatch(validRules(settings).filter((r) => categoryOk(settings, r.category, type)), merchant, type);
}

export function matchDictionary(settings, merchant, type) {
  const norm = normalizeMerchant(merchant);
  if (!norm) return null;
  let best = null;
  for (const d of DICT) {
    // 짧은 영문 키워드: 앞에서 시작하고 바로 뒤가 영문이 아니어야 함(CU역삼 O, cucumber X)
    const hit = d.prefix ? norm.startsWith(d.k) && !/[a-z]/.test(norm.charAt(d.k.length)) : norm.includes(d.k);
    if (!hit || !categoryOk(settings, d.cat, type)) continue;
    if (!best || d.k.length > best.k.length) best = d;
  }
  return best ? best.cat : null;
}

/** 추천 카테고리 { category, source: 'rule'|'ai'|'dict'|'etc' } */
export function suggestCategory(settings, merchant, type, aiCategory = null) {
  const r = matchRule(settings, merchant, type);
  if (r) return { category: r.category, source: 'rule' };
  if (aiCategory && categoryOk(settings, aiCategory, type)) return { category: aiCategory, source: 'ai' };
  const d = matchDictionary(settings, merchant, type);
  if (d) return { category: d, source: 'dict' };
  const etc = ETC_CATEGORY[type];
  if (categoryOk(settings, etc, type)) return { category: etc, source: 'etc' };
  const first = (settings.categories || []).find((c) => c.type === type && !c.hidden);
  return { category: first ? first.id : etc, source: 'etc' };
}

function randomId() {
  const b = new Uint8Array(6);
  crypto.getRandomValues(b);
  const abc = 'abcdefghijklmnopqrstuvwxyz0123456789';
  return `r_${[...b].map((x) => abc[x % abc.length]).join('')}`;
}

/**
 * 규칙 추가·갱신 (data-schema §6.4). learn = [{ merchant, type, category, exact?, keep? }]
 * exact: 이름을 바꾼 가게. 이름 규칙과 같은 단위(renameKey)로만 적용해 비슷한 이름의 다른 가게로 번지지 않게 한다.
 * keep: 사용자가 직접 고른 카테고리가 아님 → 이미 적용되는 규칙이 있으면 그대로 두고, 없을 때만 추가한다.
 * 같은 match+type 이 있으면 category 갱신, 없으면 추가. 최대 500개(오래된 것부터 삭제).
 * 반환: 새 rules 배열(바뀐 게 없으면 null)
 */
export function upsertRules(rules, learn, { me, now }) {
  const list = (Array.isArray(rules) ? rules : []).map((r) => ({ ...r }));
  let changed = false;
  for (const l of learn) {
    const key = renameKey(l.merchant);
    const own = key && list.find((r) => r && r.exact === true && !r.deleted && r.match === key && r.type === l.type);
    const match = l.exact || own ? key : normalizeMerchant(l.merchant);
    if (!match || !TYPES.includes(l.type) || !l.category) continue;
    if (l.keep && pickMatch(validRules({ rules: list }), l.merchant, l.type)) continue;
    const cur = own || list.find((r) => r && r.match === match && r.type === l.type);
    if (cur) {
      if (cur.category === l.category && !cur.deleted && (own || !cur.exact)) continue;
      Object.assign(cur, { category: l.category, updatedAt: now, updatedBy: me });
      if (cur.deleted && l.exact) cur.exact = true;
      else if (!own) delete cur.exact;
      if (cur.deleted) { cur.deleted = false; delete cur.deletedAt; }
    } else {
      list.push({ id: randomId(), match, type: l.type, category: l.category, ...(l.exact ? { exact: true } : {}), updatedAt: now, updatedBy: me });
    }
    changed = true;
  }
  if (!changed) return null;
  return capRules(list);
}

const ruleAt = (r) => (r && isIsoTime(r.updatedAt) ? r.updatedAt : '');

/** 500개 초과 시 updatedAt 오래된 것(없으면 0 취급)부터 삭제. 시각이 같으면 내용으로 갈라 두 폰이 같은 것을 버린다. 남은 항목의 순서는 유지 */
export function capRules(list) {
  if (list.length <= RULES_MAX) return list;
  const order = list.map((r, i) => i).sort((a, b) => {
    const x = ruleAt(list[a]);
    const y = ruleAt(list[b]);
    if (x !== y) return x < y ? -1 : 1;
    return JSON.stringify(list[a]) < JSON.stringify(list[b]) ? -1 : 1;
  });
  const drop = new Set(order.slice(0, list.length - RULES_MAX));
  return list.filter((_, i) => !drop.has(i));
}

const ruleKey = (r) => (r && typeof r === 'object' && typeof r.match === 'string' && r.match && TYPES.includes(r.type)
  ? `${r.type}\u0000${r.match}` : null);

/** 같은 키 두 규칙 중 이기는 쪽: updatedAt 큰 쪽(없으면 0) → updatedBy 큰 쪽 → JSON 문자열 큰 쪽(양쪽 기기가 같은 결과) */
export function pickRule(a, b) {
  const x = ruleAt(a);
  const y = ruleAt(b);
  if (x !== y) return x > y ? a : b;
  const ab = String(a.updatedBy || '');
  const bb = String(b.updatedBy || '');
  if (ab !== bb) return ab > bb ? a : b;
  return JSON.stringify(a) >= JSON.stringify(b) ? a : b;
}

/**
 * 학습 규칙 병합 (data-schema §6.4). 키 = match+type.
 * 같은 키는 updatedAt 최신 우선(deleted:true 툼스톤도 같은 규칙으로 경쟁 → 더 새로우면 삭제 유지).
 * 키를 만들 수 없는 형식 오류 항목은 양쪽 것을 중복 없이 보존. 결과 순서: remote 순서 + local 에만 있는 것.
 * 최대 500개. 반환: 새 배열(remote 와 내용이 같으면 remote 와 JSON 동일)
 */
export function mergeRules(localRules, remoteRules) {
  const remote = Array.isArray(remoteRules) ? remoteRules : [];
  const local = Array.isArray(localRules) ? localRules : [];
  const out = [];
  const index = new Map();
  const seenBad = new Set();
  const add = (r, fromLocal) => {
    const k = ruleKey(r);
    if (!k) {
      const j = JSON.stringify(r);
      if (seenBad.has(j)) return;
      seenBad.add(j);
      out.push(r);
      return;
    }
    if (!index.has(k)) {
      index.set(k, out.length);
      out.push(r);
      return;
    }
    const i = index.get(k);
    const win = fromLocal ? pickRule(r, out[i]) : pickRule(out[i], r);
    out[i] = win;
  };
  for (const r of remote) add(r, false);
  for (const r of local) add(r, true);
  return JSON.parse(JSON.stringify(capRules(out)));
}
