// 줄일 곳 찾기 (B-048). 우리 집의 평소 지출하고만 비교한다. 화면과 저장소에 의존하지 않는다.
import { addMonths, monthOf } from './model.js';

/** 제안할 수 있는 카테고리. 주거·의료·경조사·교육·세금 등은 제안하지 않는다 */
const CUTTABLE = ['food', 'food_personal', 'dining', 'cafe', 'living', 'transport', 'shopping', 'culture', 'allowance', 'expense_etc'];
const MIN_CUT = 10000;
const ONE_OFF = 200000; // 이 금액 이상이면서 그 카테고리의 다음으로 큰 지출의 3배가 넘는 1건은 어쩌다 한 번 쓴 돈으로 본다
const MAX_ITEMS = 3;

const sum = (list) => list.reduce((s, t) => s + t.amount, 0);

/**
 * 끝난 달 최대 3개월에서 "가장 적게 쓴 달만큼" 쓰면 줄어드는 금액이 큰 순서.
 * 반환: 비교할 달이 2개가 안 되거나 줄일 곳이 없으면 null
 * { months: ['YYYY-MM'], items: [{ category, avg, low, cut, shop: { name, count, amount } | null }], subs: { count, amount } | null }
 */
export function findCuts(transactions, today) {
  const now = monthOf(today);
  const spent = [-3, -2, -1].map((n) => {
    const ym = addMonths(now, n);
    const list = transactions.filter((t) => !t.deleted && t.type === 'expense' && monthOf(t.date) === ym);
    return { ym, list, count: list.length };
  });
  // 쓰기 시작한 달처럼 기록이 듬성듬성한 달은 "적게 쓴 달"로 잘못 보이므로 뺀다
  const most = Math.max(...spent.map((m) => m.count));
  const months = spent.filter((m) => m.count > 0 && m.count * 2 >= most);
  if (months.length < 2) return null;

  const items = [];
  for (const category of CUTTABLE) {
    const all = months.flatMap((m) => m.list.filter((t) => t.category === category));
    const [first, second] = all.slice().sort((a, b) => b.amount - a.amount);
    const oneOff = second && first.amount >= ONE_OFF && first.amount > second.amount * 3 ? first : null;
    const usual = (t) => t !== oneOff;
    const per = months.map((m) => sum(m.list.filter((t) => t.category === category && usual(t))));
    const low = Math.min(...per);
    if (low <= 0) continue; // 안 쓴 달이 있으면 비교할 평소가 없다
    const avg = Math.floor(per.reduce((s, n) => s + n, 0) / per.length);
    const cut = Math.floor((avg - low) / MIN_CUT) * MIN_CUT;
    if (cut >= MIN_CUT) items.push({ category, avg, low, cut, shop: topShop(all.filter(usual)) });
  }
  if (!items.length) return null;
  items.sort((a, b) => b.cut - a.cut || CUTTABLE.indexOf(a.category) - CUTTABLE.indexOf(b.category));
  return { months: months.map((m) => m.ym), items: items.slice(0, MAX_ITEMS), subs: subscriptions(months) };
}

/** 가장 자주 간 곳. 3번은 넘어야 보여 준다 */
function topShop(list) {
  const by = new Map();
  for (const t of list) {
    const name = (t.memo || '').trim();
    if (!name) continue;
    const s = by.get(name) || { name, count: 0, amount: 0 };
    s.count += 1;
    s.amount += t.amount;
    by.set(name, s);
  }
  const top = [...by.values()].sort((a, b) => b.count - a.count || b.amount - a.amount)[0];
  return top && top.count >= 3 ? top : null;
}

/** 비교한 모든 달에 같은 이름으로 나간 통신·구독. 금액은 마지막 달 */
function subscriptions(months) {
  const of = (m) => m.list.filter((t) => t.category === 'telecom' && (t.memo || '').trim());
  const last = of(months[months.length - 1]);
  const every = last.filter((t) => months.every((m) => of(m).some((x) => x.memo.trim() === t.memo.trim())));
  return every.length ? { count: new Set(every.map((t) => t.memo.trim())).size, amount: sum(every) } : null;
}
