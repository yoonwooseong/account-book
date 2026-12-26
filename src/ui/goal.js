// 목표 탭: 현재 자산과 목표까지 남은 금액 (B-047)
import { h, categoryInfo } from './dom.js';
import { syncBadge } from './syncstatus.js';
import { foldPanel, keepOpen } from './fold.js';
import { openGoalSheet } from './goalsheet.js';
import { barRow, section } from './dashboard.js';
import { formatMonthLabel, formatWon, todayLocal } from '../model.js';
import { findCuts } from '../cut.js';
import { ASSETS, fasterBy, formatShort, goalView, readGoal } from '../goal.js';

const STALE_DAYS = 31;
let cheer = null; // 방금 넘은 단계. 앱을 다시 열 때까지 보여 준다

const line = (icon, ...body) => h('li', { class: 'goal-line' }, h('span', { class: 'goal-line-icon', 'aria-hidden': 'true' }, icon), h('span', null, ...body));
const b = (text) => h('strong', null, text);

function lines(v, goal) {
  const out = [];
  if (v.done) {
    out.push(line('🎉', '목표를 이뤘어요. 정말 고생 많았어요!'));
  } else if (v.arrive) {
    out.push(line('📅', '이대로면 ', b(`${formatMonthLabel(v.arrive)}쯤`), ` 도착해요 (월평균 ${formatShort(v.avg)})`));
    if (v.boost) out.push(line('🚀', `한 달에 ${formatShort(v.boost.extra)} 더 모으면 `, b(`${v.boost.faster}개월 빨라져요`)));
  } else if (v.avg > 0) {
    out.push(line('📅', '한 달에 ', b(formatShort(Math.ceil(v.left / 120), { up: true })), '씩 모으면 10년 안에 도착해요'));
  } else {
    out.push(line('📅', v.hasSaving && v.months ? '지난 석 달은 저축 기록이 없어요. 다시 기록하면 언제 도착할지 알려 드려요' : '저축·투자를 한 달 기록하면 언제 도착할지 알려 드려요'));
  }
  if (v.due) {
    if (v.due.passed) out.push(line('🗓️', '정한 달이 지났어요. 새로 정하고 이어 가요'));
    else {
      out.push(line('🗓️', `${formatMonthLabel(goal.due)}까지 한 달에 `, b(formatShort(v.due.need, { up: true })),
        v.due.ahead > 0 ? ` · 지금 속도면 ${v.due.ahead}개월 먼저 도착` : ''));
    }
  }
  if (v.monthSaved > 0) out.push(line('✨', '이번 달 ', b(`+${formatShort(v.monthSaved)}`), v.monthPct > 0 && !v.done ? `, 목표의 ${v.monthPct}%를 모았어요` : ''));
  else out.push(line('✨', '이번 달 첫 저축을 기록해 보세요'));
  if (v.sameDay > 0) out.push(line('ℹ️', `금액을 맞춘 날 기록한 ${formatWon(v.sameDay)}은 자산에 더하지 않았어요. 빠졌다면 아래 금액 맞추기에서 넣어 주세요`));
  if (v.nextStep) out.push(line('🚩', `다음 단계 ${v.nextStep.pct}%까지 `, b(formatShort(v.nextStep.left))));
  if (v.sinceStart > 0) out.push(line('👣', '목표를 정한 뒤 늘어난 금액 ', b(formatShort(v.sinceStart))));
  return out;
}

/** 줄일 곳 한 줄. 누르면 이유와 다른 후보가 펼쳐진다 */
function cutLine(found, v, settings) {
  const effect = (cut) => {
    const n = fasterBy(v, cut);
    return n > 0 ? `${n}개월 빨라져요` : `한 달에 ${formatShort(cut)} 더 모을 수 있어요`;
  };
  const [top] = found.items;
  return keepOpen(h('details', { class: 'goal-cut' },
    h('summary', null, h('span', { class: 'goal-line-icon', 'aria-hidden': 'true' }, '🔍'),
      h('span', null, `${categoryInfo(settings, top.category).name}, 가장 적게 쓴 달만큼 쓰면 `, b(effect(top.cut)))),
    h('ul', { class: 'cut-list' },
      found.items.map((x) => {
        const c = categoryInfo(settings, x.category);
        return h('li', null, `${c.icon} ${c.name} 월 ${formatShort(x.avg)} → ${formatShort(x.low)}`,
          h('span', { class: 'muted' }, [effect(x.cut), x.shop ? `자주 간 곳 ${x.shop.name} ${x.shop.count}번, ${formatShort(x.shop.amount)}` : ''].filter(Boolean).join(' · ')));
      }),
      found.subs ? h('li', null, `📱 매달 나가는 통신·구독 ${found.subs.count}건, ${formatShort(found.subs.amount)}`, h('span', { class: 'muted' }, '안 쓰는 것이 있는지 확인해 보세요')) : null),
    h('p', { class: 'muted small' }, `${found.months.map((m) => `${Number(m.slice(5))}월`).join('·')} 내역 기준. 아낀 돈을 저축해야 목표가 가까워져요.`)), 'goal-cut');
}

function assetRow(icon, name, amount, note) {
  return h('li', { class: 'asset-row' },
    h('span', null, h('span', { class: 'bar-icon', 'aria-hidden': 'true' }, icon), name),
    h('span', { class: 'asset-amount' }, formatWon(amount), note ? h('span', { class: 'asset-note' }, note) : null));
}

export function renderGoal(ctx, root) {
  const { store } = ctx;
  const goal = readGoal(store.getSettings());
  root.append(h('header', { class: 'topbar' }, h('h1', { class: 'page-title' }, '목표')), syncBadge(ctx));
  if (!goal) {
    cheer = null;
    root.append(h('div', { class: 'empty' },
      h('p', { class: 'goal-empty-icon', 'aria-hidden': 'true' }, '🏡'),
      h('p', { class: 'empty-title' }, '함께 모을 목표를 정해 볼까요?'),
      h('p', { class: 'empty-desc' }, '지금 자산을 한 번만 넣으면 저축을 기록할 때마다 얼마나 가까워졌는지 보여 드려요.'),
      h('button', { type: 'button', class: 'btn btn-primary goal-start', onclick: () => openGoalSheet(ctx, { goal: true, assets: true }) }, '목표 정하기')));
    return;
  }

  const all = store.getAllTransactions();
  const v = goalView(goal, all, todayLocal());
  const cuts = v.done ? null : findCuts(all, todayLocal());
  const key = `${goal.start.at}:${goal.amount}`;
  if (store.passGoalStep(key, v.step)) cheer = `${key}:${v.step}`;
  const cheerBox = h('div', { class: 'goal-cheer', role: 'status' });
  if (cheer === `${key}:${v.step}` && !v.done) cheerBox.append(`🎉 ${v.step * 10}% 지점을 넘었어요!`);
  else cheerBox.hidden = true;

  root.append(
    h('section', { class: 'panel goal-card' },
      h('div', { class: 'goal-head' }, h('h2', { class: 'goal-name' }, goal.name),
        h('button', { type: 'button', class: 'link-btn', onclick: () => openGoalSheet(ctx, { goal: true }) }, '목표 수정')),
      h('p', { class: 'goal-left' }, v.done ? '목표 달성' : [h('span', { class: 'goal-left-label' }, '앞으로 '), formatShort(v.left)]),
      h('div', {
        class: 'goal-track', role: 'progressbar', 'aria-label': '목표 달성률', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(v.pct),
      }, h('div', { class: 'goal-fill', style: { width: `${v.pct}%` } })),
      h('p', { class: 'goal-sub' }, h('strong', null, `${v.pct}%`), h('span', null, `목표 ${formatShort(goal.amount)}`)),
      v.fromStart ? h('p', { class: 'muted small' }, '목표를 정한 날부터의 진행률이에요.') : null),
    cheerBox,
    h('section', { class: 'panel' }, h('ul', { class: 'goal-lines' }, lines(v, goal)), cuts ? cutLine(cuts, v, store.getSettings()) : null),
    foldPanel('goal-assets', goal.loan ? '순자산' : '현재 자산', { text: formatWon(v.net) },
      h('ul', { class: 'asset-list' },
        ASSETS.filter((a) => v.assets[a.id] > 0).map((a) => assetRow(a.icon, a.name, v.assets[a.id], v.added[a.id] ? `내역 +${formatShort(v.added[a.id])}` : '')),
        goal.loan ? assetRow('🏦', '대출', -goal.loan) : null),
      h('p', { class: 'muted small' }, `${Number(goal.at.slice(5, 7))}월 ${Number(goal.at.slice(8))}일에 맞춘 금액에 그 뒤 기록한 저축·투자를 더했어요. 투자 손익과 대출 상환은 금액 맞추기로 반영해 주세요.`)),
    h('button', { type: 'button', class: 'btn btn-block goal-fix', onclick: () => openGoalSheet(ctx, { assets: true }) },
      v.staleDays >= STALE_DAYS ? `금액 맞추기 · 맞춘 지 ${v.staleDays}일 됐어요` : '금액 맞추기'),
  );
  const max = Math.max(...v.history.map((m) => m.amount));
  if (max > 0) {
    root.append(section('최근 6개월 저축·투자', h('ul', { class: 'bars goal-bars' }, v.history.map((m) => barRow({
      label: `${Number(m.ym.slice(5))}월`, amount: m.amount, pct: (m.amount * 100) / max, color: 'var(--saving)', showPct: false,
    })))));
  }
}
