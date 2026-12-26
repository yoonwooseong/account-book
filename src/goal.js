// 자산 목표 계산 (B-047). 화면과 저장소에 의존하지 않는 순수 함수만 둔다.
import { MAX_AMOUNT, addMonths, charCount, isIsoTime, isValidDate, isValidMonth, monthOf } from './model.js';

export const GOAL_NAME_MAX = 20;
/** 자산 항목. cats: 기준일 뒤 저축·투자 내역이 더해질 카테고리(나머지 저축은 etc) */
export const ASSETS = [
  { id: 'saving', name: '예·적금', icon: '🐷', cats: ['deposit', 'subscription_saving'] },
  { id: 'invest', name: '투자·연금', icon: '📈', cats: ['invest', 'pension'] },
  { id: 'cash', name: '현금·통장', icon: '💵', cats: [] },
  { id: 'home', name: '보증금·부동산', icon: '🏠', cats: [] },
  { id: 'etc', name: '기타', icon: '💰', cats: [] },
];

const EXTRA_STEPS = [100000, 200000, 300000, 500000, 1000000];
const MAX_MONTHS = 600; // 50년 넘게 걸리는 예상은 보여 주지 않는다

const monthsFor = (left, per) => (per > 0 ? Math.ceil(left / per) : Infinity);
const isWon = (n) => Number.isInteger(n) && n >= 0 && n <= MAX_AMOUNT;
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const goalAt = (g) => (isObj(g) && isIsoTime(g.updatedAt) ? g.updatedAt : '');

/** settings.goal → 쓸 수 있는 목표. 없거나 지웠거나 형식이 틀리면 null */
export function readGoal(settings) {
  const g = settings && settings.goal;
  if (!goalAt(g) || g.deleted || !isWon(g.amount) || g.amount < 1 || !isValidDate(g.at) || !isObj(g.assets)) return null;
  const assets = {};
  for (const a of ASSETS) assets[a.id] = isWon(g.assets[a.id]) ? g.assets[a.id] : 0;
  const loan = isWon(g.loan) ? g.loan : 0;
  const s = isObj(g.start) && isValidDate(g.start.at) && Number.isInteger(g.start.net) ? g.start : { at: g.at, net: netOf(assets, loan) };
  return {
    name: typeof g.name === 'string' && g.name.trim() ? g.name.trim() : '우리집 목표',
    amount: g.amount, due: isValidMonth(g.due) ? g.due : null, at: g.at, assetsAt: isIsoTime(g.assetsAt) ? g.assetsAt : null, assets, loan, start: { at: s.at, net: s.net },
  };
}

/** 함께 고치는 묶음. 묶음마다 고친 시각을 두어, 한 폰은 이름을 고치고 다른 폰은 금액을 맞춰도 둘 다 남게 한다 */
const PARTS = { infoAt: ['name', 'amount', 'due'], assetsAt: ['assets', 'loan', 'at'] };

/** 두 폰의 목표 합치기. 어느 폰에서 합쳐도 결과가 같다. 한쪽이라도 지운 표시면 나중에 고친 쪽 전체를 쓴다 */
export function newerGoal(a, b) {
  const x = goalAt(a);
  const y = goalAt(b);
  if (!x || !y) return x ? a : y ? b : undefined;
  const aWins = x !== y ? x > y : JSON.stringify(a) >= JSON.stringify(b);
  const [win, lose] = aWins ? [a, b] : [b, a];
  if (win.deleted || lose.deleted) return win;
  const out = { ...win };
  for (const [stamp, keys] of Object.entries(PARTS)) {
    if (!isIsoTime(lose[stamp]) || !(lose[stamp] > (win[stamp] || ''))) continue;
    for (const k of [...keys, stamp]) out[k] = lose[k];
  }
  return out;
}

export function netOf(assets, loan) {
  return ASSETS.reduce((s, a) => s + (assets[a.id] || 0), 0) - (loan || 0);
}

/** 저장 전 확인. 문제 없으면 null, 있으면 안내 문구 */
export function checkGoal(g) {
  const len = charCount(g.name);
  if (len < 1 || len > GOAL_NAME_MAX) return `목표 이름은 1~${GOAL_NAME_MAX}자로 입력해 주세요.`;
  if (!isWon(g.amount) || g.amount < 1) return '목표 금액을 입력해 주세요.';
  if (g.due != null && !isValidMonth(g.due)) return '목표 날짜를 다시 골라 주세요.';
  if (!isWon(g.loan) || ASSETS.some((a) => !isWon(g.assets[a.id]))) return '자산 금액을 다시 확인해 주세요.';
  return null;
}

const monthsBetween = (from, to) => (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7));
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);

/** 지금의 자산: 기준 금액 + 기준일 다음 날부터 오늘까지의 저축·투자 내역 */
export function currentAssets(goal, transactions, today) {
  const assets = { ...goal.assets };
  const added = Object.fromEntries(ASSETS.map((a) => [a.id, 0]));
  for (const t of transactions) {
    if (t.deleted || t.type !== 'saving' || t.date <= goal.at || t.date > today) continue;
    const id = (ASSETS.find((a) => a.cats.includes(t.category)) || { id: 'etc' }).id;
    assets[id] += t.amount;
    added[id] += t.amount;
  }
  return { assets, added, net: netOf(assets, goal.loan) };
}

/** 화면에 보일 값 전부 */
export function goalView(goal, transactions, today) {
  const live = transactions.filter((t) => !t.deleted && t.date <= today);
  const { assets, added, net } = currentAssets(goal, live, today);
  const left = Math.max(0, goal.amount - net);
  // 빚이 더 많은 상태로 시작했으면 시작한 곳을 0% 로 본다. 빚을 갚아도 막대가 안 움직이는 일을 막는다
  const floor = Math.min(0, goal.start.net, goal.amount - 1);
  const span = goal.amount - floor;
  const ratio = Math.max(0, Math.min(1, (net - floor) / span));
  const done = left === 0;
  const pct = done ? 100 : Math.min(99.9, Math.floor(ratio * 1000) / 10);
  const step = done ? 10 : Math.min(9, Math.floor(ratio * 10));

  const now = monthOf(today);
  const byMonth = new Map();
  let first = null;
  for (const t of live) {
    const ym = monthOf(t.date);
    if (!first || ym < first) first = ym;
    if (t.type === 'saving') byMonth.set(ym, (byMonth.get(ym) || 0) + t.amount);
  }
  const history = [-5, -4, -3, -2, -1, 0].map((n) => ({ ym: addMonths(now, n), amount: byMonth.get(addMonths(now, n)) || 0 }));
  // 끝난 달만, 가계부를 쓰기 시작한 달부터 최대 3개월
  const ended = history.slice(2, 5).filter((m) => first && m.ym >= first);
  const avg = ended.length ? Math.floor(ended.reduce((s, m) => s + m.amount, 0) / ended.length) : 0;
  const months = monthsFor(left, avg);
  const reachable = !done && months <= MAX_MONTHS;
  let boost = null;
  if (reachable) {
    for (const extra of EXTRA_STEPS) {
      const faster = months - monthsFor(left, avg + extra);
      if (faster > 0) { boost = { extra, faster }; break; }
    }
  }
  let due = null;
  if (goal.due && !done) {
    const n = monthsBetween(now, goal.due);
    due = n < 0 ? { passed: true } : { need: Math.ceil(left / Math.max(1, n)), ahead: reachable ? n - months : null };
  }
  // 금액을 맞춘 날, 맞춘 뒤에 적은 저축. 이미 넣은 금액인지 알 수 없어 더하지 않고 화면에서 알린다
  const sameDay = live.filter((t) => t.type === 'saving' && t.date === goal.at && goal.assetsAt && t.createdAt > goal.assetsAt)
    .reduce((s, t) => s + t.amount, 0);
  const monthSaved = byMonth.get(now) || 0;
  return {
    assets, added, net, left, pct, step, done, months: ended.length, avg,
    arrive: reachable ? addMonths(now, months) : null,
    boost, due, monthSaved, sameDay, hasSaving: live.some((t) => t.type === 'saving'),
    monthPct: Math.round((monthSaved / span) * 1000) / 10,
    nextStep: done || step >= 9 ? null : { pct: (step + 1) * 10, left: Math.max(1, Math.ceil(floor + (span * (step + 1)) / 10 - net)) },
    sinceStart: net - goal.start.net,
    fromStart: floor < 0,
    history,
    staleDays: daysBetween(goal.at, today),
  };
}

/** 한 달에 extra 를 더 모으면 빨라지는 개월. 도착 예상이 없으면 0 */
export function fasterBy(view, extra) {
  return view.arrive ? monthsFor(view.left, view.avg) - monthsFor(view.left, view.avg + extra) : 0;
}

/** 6,500만원 · 1억 2,345만원. 만원 미만은 버리고, up 이면 올린다(모아야 할 금액). 정확한 금액은 formatWon */
export function formatShort(n, { up = false } = {}) {
  const v = up && n >= 10000 ? Math.ceil(n / 10000) * 10000 : Math.abs(n);
  const sign = n < 0 ? '−' : '';
  if (v < 10000) return `${sign}${v.toLocaleString('ko-KR')}원`;
  const eok = Math.floor(v / 100000000);
  const man = Math.floor((v % 100000000) / 10000);
  return `${sign}${[eok ? `${eok.toLocaleString('ko-KR')}억` : '', man ? `${man.toLocaleString('ko-KR')}만` : ''].filter(Boolean).join(' ')}원`;
}
