// 순수 함수 모음: 날짜·금액 형식, 검증, 집계, merge.
// DOM·localStorage 에 의존하지 않는다 (콘솔에서 바로 검증 가능).
import { SCHEMA_VERSION } from './version.js';

export const TYPES = ['expense', 'income', 'saving'];
export const TYPE_LABEL = { expense: '지출', income: '수입', saving: '저축' };
export const MEMBERS = ['husband', 'wife', 'joint'];
export const DEVICE_USERS = ['husband', 'wife'];
// 알려진 source 값(참고용). 검증은 "1~SOURCE_MAX 자 문자열"이면 통과하고 그 밖의 값도 보존한다(이후 버전 호환).
export const SOURCES = ['manual', 'csv', 'sms', 'paste'];
export const SOURCE_MAX = 32;
export const MAX_AMOUNT = 9999999999;
export const MEMO_MAX = 100;
export const MEMBER_NAME_MAX = 10;

/** 화면에 보이는 글자 수(이모지 1개 = 1자). Intl.Segmenter 미지원이면 코드 포인트 수 */
export function charCount(str) {
  const s = String(str ?? '');
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    let n = 0;
    for (const _ of new Intl.Segmenter('ko', { granularity: 'grapheme' }).segment(s)) n += 1;
    return n;
  }
  return [...s].length;
}

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
const pad2 = (n) => String(n).padStart(2, '0');

// ---------- 날짜 ----------

/** 로컬 기준 YYYY-MM-DD (toISOString 은 UTC 라 한국 오전 9시 전 전날이 됨) */
export function todayLocal(d = new Date()) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function currentMonth() {
  return todayLocal().slice(0, 7);
}

export function daysAgoLocal(n) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return todayLocal(d);
}

export function nowIso() {
  return new Date().toISOString();
}

/** 수정 시각으로 쓸 now. 상대 폰 시계가 빨라 prev 가 더 늦으면 prev 바로 뒤 (병합에서 이 수정이 지지 않게) */
export function laterThan(prev, now) {
  const p = Date.parse(prev);
  return p >= Date.parse(now) && p < Date.UTC(9999, 0) ? new Date(p + 1).toISOString() : now;
}

export function monthOf(date) {
  return String(date).slice(0, 7);
}

export function isValidMonth(ym) {
  return typeof ym === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(ym);
}

export function isValidDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

export function isIsoTime(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(s);
}

export function addMonths(ym, n) {
  const [y, m] = ym.split('-').map(Number);
  const idx = y * 12 + (m - 1) + n;
  return `${Math.floor(idx / 12)}-${pad2((idx % 12) + 1)}`;
}

export function formatMonthLabel(ym) {
  const [y, m] = ym.split('-').map(Number);
  return `${y}년 ${m}월`;
}

/** '2026-12-20' → '12월 20일 (일)' */
export function formatDateHeader(date) {
  const [y, m, d] = date.split('-').map(Number);
  const wd = WEEKDAYS[new Date(y, m - 1, d).getDay()];
  return `${m}월 ${d}일 (${wd})`;
}

// ---------- 금액 ----------

export function formatNumber(n) {
  return Number(n).toLocaleString('ko-KR');
}

export function formatWon(n) {
  return `${formatNumber(n)}원`;
}

/** 지출 -12,000원 / 수입 +3,850,000원 / 저축 12,000원 */
export function formatSignedAmount(tx) {
  if (tx.type === 'expense') return `-${formatWon(tx.amount)}`;
  if (tx.type === 'income') return `+${formatWon(tx.amount)}`;
  return formatWon(tx.amount);
}

/** 숫자 문자열에 천 단위 콤마 (Number 변환 없이, 긴 입력도 안전) */
export function groupDigits(digits) {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/**
 * 금액 입력값 검증. 반환 { ok, value, error, empty }
 * 정수(원)만 허용: 0, 빈 값, 음수, 소수, 최대값 초과는 ok:false
 */
export function parseAmountInput(raw) {
  const s = String(raw ?? '').trim();
  if (s === '') return { ok: false, value: null, error: '', empty: true };
  if (s.includes('-')) return { ok: false, value: null, error: '음수는 입력할 수 없어요.' };
  if (s.includes('.')) return { ok: false, value: null, error: '소수는 입력할 수 없어요. 원 단위로 입력하세요.' };
  const digits = s.replace(/,/g, '');
  if (!/^\d+$/.test(digits)) return { ok: false, value: null, error: '숫자만 입력하세요.' };
  const trimmed = digits.replace(/^0+(?=\d)/, '');
  if (trimmed.length > 10 || Number(trimmed) > MAX_AMOUNT) {
    return { ok: false, value: null, error: `최대 ${formatWon(MAX_AMOUNT)}까지 입력할 수 있어요.` };
  }
  const value = Number(trimmed);
  if (value === 0) return { ok: false, value: null, error: '0원은 저장할 수 없어요.' };
  return { ok: true, value, error: '' };
}

/** 정수 반올림 퍼센트(소수 첫째 자리). total 0 이면 null */
export function roundPct(part, total) {
  if (!total) return null;
  return Math.round((part * 1000) / total) / 10;
}

/** 여러 값의 비중을 소수 첫째 자리까지, 합계가 정확히 100.0 이 되게 (최대 잔여 방식) */
export function distributePercent(amounts) {
  const total = amounts.reduce((s, a) => s + a, 0);
  if (total <= 0) return amounts.map(() => 0);
  const rows = amounts.map((a, i) => ({ i, units: Math.floor((a * 1000) / total), rem: (a * 1000) % total }));
  let left = 1000 - rows.reduce((s, r) => s + r.units, 0);
  const byRem = rows.slice().sort((x, y) => y.rem - x.rem || x.i - y.i);
  for (const r of byRem) {
    if (left <= 0) break;
    if (r.rem > 0) { r.units += 1; left -= 1; }
  }
  return rows.map((r) => r.units / 10);
}

export function formatPct(p) {
  return p == null ? '-' : `${p.toFixed(1)}%`;
}

// ---------- 거래 검증 / 정렬 ----------

/** data-schema §2 검증. 문제 없으면 null, 있으면 한국어 오류 문자열 */
export function validateTransaction(tx) {
  if (!tx || typeof tx !== 'object' || Array.isArray(tx)) return '거래 형식이 올바르지 않아요.';
  if (typeof tx.id !== 'string' || tx.id.length < 8) return 'id 가 올바르지 않아요.';
  if (!isValidDate(tx.date)) return `날짜가 올바르지 않아요: ${String(tx.date)}`;
  if (!TYPES.includes(tx.type)) return `구분(type)이 올바르지 않아요: ${String(tx.type)}`;
  if (!Number.isInteger(tx.amount) || tx.amount < 1 || tx.amount > MAX_AMOUNT) return `금액이 올바르지 않아요: ${String(tx.amount)}`;
  if (typeof tx.category !== 'string' || !tx.category) return '카테고리가 없어요.';
  if (!MEMBERS.includes(tx.member)) return `사용자(member)가 올바르지 않아요: ${String(tx.member)}`;
  if (tx.memo != null && (typeof tx.memo !== 'string' || tx.memo.length > MEMO_MAX)) return `메모는 ${MEMO_MAX}자 이하여야 해요.`;
  if (typeof tx.fixed !== 'boolean') return 'fixed 값이 올바르지 않아요.';
  // 알 수 없는 source 값(이후 버전)은 거부하지 않고 보존한다 — 문자열이기만 하면 됨
  if (typeof tx.source !== 'string' || !tx.source || tx.source.length > SOURCE_MAX) return `source 값이 올바르지 않아요: ${String(tx.source).slice(0, SOURCE_MAX)}`;
  if (!isIsoTime(tx.createdAt) || !isIsoTime(tx.updatedAt)) return '생성/수정 시각 형식이 올바르지 않아요.';
  if (!DEVICE_USERS.includes(tx.createdBy) || !DEVICE_USERS.includes(tx.updatedBy)) return 'createdBy/updatedBy 값이 올바르지 않아요.';
  if (typeof tx.deleted !== 'boolean') return 'deleted 값이 올바르지 않아요.';
  if (tx.deletedAt != null && !isIsoTime(tx.deletedAt)) return 'deletedAt 형식이 올바르지 않아요.';
  if (tx.importKey != null && typeof tx.importKey !== 'string') return 'importKey 형식이 올바르지 않아요.';
  return null;
}

/** 표시용: 날짜 내림차순 → createdAt 내림차순 */
export function compareForDisplay(a, b) {
  if (a.date !== b.date) return a.date < b.date ? 1 : -1;
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
  return 0;
}

/** 저장용: 날짜 오름차순 → createdAt 오름차순 → id (git diff 깔끔, 기기마다 같은 순서) */
export function compareForStorage(a, b) {
  const d = -compareForDisplay(a, b);
  if (d) return d;
  const ai = String(a.id);
  const bi = String(b.id);
  return ai < bi ? -1 : ai > bi ? 1 : 0;
}

// ---------- settings 검증 (백업·원격 공용, data-schema §6) ----------

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * settings 객체 검증. 문제 없으면 null, 있으면 { code, message }.
 * code: 'version'(상위 schemaVersion) | 'format'
 */
export function validateSettings(s, now = Date.now()) {
  const bad = (m) => ({ code: 'format', message: m });
  if (!s || typeof s !== 'object' || Array.isArray(s)) return bad('settings 가 객체가 아님');
  if (Number(s.schemaVersion) > SCHEMA_VERSION) return { code: 'version', message: '상위 버전' };
  if (!isIsoTime(s.updatedAt)) return bad('updatedAt 형식');
  if (Date.parse(s.updatedAt) > now + DAY_MS) return bad('updatedAt 이 미래 시각');
  const m = s.members;
  if (!m || typeof m !== 'object' || Array.isArray(m)) return bad('members');
  for (const k of MEMBERS) {
    if (!m[k] || typeof m[k] !== 'object' || typeof m[k].name !== 'string' || !m[k].name) return bad(`members.${k}`);
  }
  if (!Array.isArray(s.categories) || s.categories.length < 1) return bad('categories 가 비어 있음');
  for (const c of s.categories) {
    if (!c || typeof c !== 'object' || typeof c.id !== 'string' || !c.id
      || !TYPES.includes(c.type) || typeof c.name !== 'string' || !c.name) return bad('카테고리 항목');
  }
  return null;
}

// ---------- merge (data-schema §5) ----------

/** 같은 id 두 레코드 중 이기는 쪽. updatedAt 큰 쪽, 같으면 updatedBy 사전순 큰 쪽, 그래도 같으면 JSON 문자열 큰 쪽(양쪽 기기가 같은 결과) */
export function pickNewer(a, b) {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? a : b;
  const ab = a.updatedBy || '';
  const bb = b.updatedBy || '';
  if (ab !== bb) return ab > bb ? a : b;
  return JSON.stringify(a) >= JSON.stringify(b) ? a : b;
}

/**
 * 레코드 단위 LWW merge (백업 가져오기·동기화 공용). 알 수 없는 필드는 레코드째 보존된다.
 * 반환 { transactions, added, updated, changedIds } — changedIds: local 기준으로 바뀐(추가·갱신) id
 */
export function mergeTransactions(local, incoming) {
  const map = new Map();
  for (const t of local) map.set(t.id, t);
  let added = 0;
  let updated = 0;
  const changedIds = [];
  for (const t of incoming) {
    const cur = map.get(t.id);
    if (!cur) {
      map.set(t.id, t);
      added += 1;
      changedIds.push(t.id);
      continue;
    }
    const win = pickNewer(cur, t);
    if (win !== cur && JSON.stringify(win) !== JSON.stringify(cur)) {
      map.set(t.id, win);
      updated += 1;
      changedIds.push(t.id);
    }
  }
  return { transactions: [...map.values()], added, updated, changedIds };
}

// ---------- 집계 (B-004) ----------

const emptyByMember = () => ({ husband: 0, wife: 0, joint: 0 });

/**
 * 월 집계. transactions 에 툼스톤이 섞여 있어도 제외하고 계산한다.
 * 모든 합계는 정수 연산.
 */
export function summarize(transactions, settings) {
  const live = transactions.filter((t) => !t.deleted);
  const catMap = new Map((settings.categories || []).map((c) => [c.id, c]));
  const totals = { income: 0, expense: 0, saving: 0 };
  const byMember = { income: emptyByMember(), expense: emptyByMember(), saving: emptyByMember() };
  const catTotals = new Map();
  let unknownExpense = 0;
  let fixedExpense = 0;

  for (const t of live) {
    if (!(t.type in totals)) continue;
    totals[t.type] += t.amount;
    if (t.member in byMember[t.type]) byMember[t.type][t.member] += t.amount;
    if (t.type === 'expense') {
      if (t.fixed) fixedExpense += t.amount;
      const c = catMap.get(t.category);
      if (c && c.type === 'expense') catTotals.set(c.id, (catTotals.get(c.id) || 0) + t.amount);
      else unknownExpense += t.amount;
    }
  }

  const sortedCats = [...catTotals.entries()]
    .map(([id, amount]) => {
      const c = catMap.get(id);
      return { id, name: c.name, icon: c.icon, amount, order: c.order ?? 999 };
    })
    .sort((a, b) => b.amount - a.amount || a.order - b.order);
  const top = sortedCats.slice(0, 6);
  const rest = sortedCats.slice(6);
  const etcAmount = rest.reduce((s, r) => s + r.amount, 0) + unknownExpense;
  const categoryRows = top.map(({ id, name, icon, amount }) => ({ id, name, icon, amount }));
  if (etcAmount > 0) categoryRows.push({ id: '__etc', name: '기타', icon: '⋯', amount: etcAmount });
  const catPcts = distributePercent(categoryRows.map((r) => r.amount));
  categoryRows.forEach((r, i) => { r.pct = catPcts[i]; });

  const memberExpensePcts = distributePercent(MEMBERS.map((m) => byMember.expense[m]));
  const memberExpense = MEMBERS.map((m, i) => ({ member: m, amount: byMember.expense[m], pct: memberExpensePcts[i] }));

  return {
    count: live.length,
    income: totals.income,
    expense: totals.expense,
    saving: totals.saving,
    balance: totals.income - totals.expense - totals.saving,
    savingRate: roundPct(totals.saving, totals.income),
    categories: categoryRows,
    memberExpense,
    byMember,
    fixedExpense,
    variableExpense: totals.expense - fixedExpense,
    fixedPct: roundPct(fixedExpense, totals.expense),
  };
}

// ---------- 입력 화면 도우미 (B-002) ----------

/** 최근 sinceDate 이후(포함) 해당 type 카테고리 사용 횟수 Map */
export function categoryUsage(transactions, type, sinceDate) {
  const counts = new Map();
  for (const t of transactions) {
    if (t.deleted || t.type !== type || t.date < sinceDate) continue;
    counts.set(t.category, (counts.get(t.category) || 0) + 1);
  }
  return counts;
}

/** 카테고리 정렬: 사용 횟수 많은 순 → 기본 order 순 */
export function sortCategories(categories, usage) {
  return categories.slice().sort((a, b) => {
    const d = (usage.get(b.id) || 0) - (usage.get(a.id) || 0);
    if (d) return d;
    return (a.order ?? 999) - (b.order ?? 999);
  });
}

/** 최근 항목: 같은 type, memo+category 중복 제거, 최신 createdAt 순 최대 limit 개 */
export function recentTemplates(transactions, type, limit = 5) {
  const seen = new Set();
  const out = [];
  const sorted = transactions
    .filter((t) => !t.deleted && t.type === type)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
  for (const t of sorted) {
    const key = `${t.memo || ''}\u0000${t.category}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
    if (out.length >= limit) break;
  }
  return out;
}
