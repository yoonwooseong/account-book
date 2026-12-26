// SC-1 월간 대시보드 (B-004)
import { h, monthPicker } from './dom.js';
import { syncBadge } from './syncstatus.js';
import { vaultBanner } from './vaultpanel.js';
import { joinBanner } from './qrjoin.js';
import { currentMonth, summarize, formatNumber, formatWon, formatPct, MEMBERS } from '../model.js';

/** 이번 달 요약: 저축·투자를 크게, 수입·지출·잔액은 아래에 나란히 */
function summary(s, month) {
  const thisMonth = month === currentMonth();
  const label = thisMonth ? '이번 달 저축·투자' : `${Number(month.slice(5))}월 저축·투자`;
  let note = s.savingRate == null ? '' : `저축률 ${formatPct(s.savingRate)}`;
  if (!s.saving) note = thisMonth ? '아직 기록이 없어요' : '기록이 없어요';
  const cell = (name, amount, cls) => {
    const text = formatNumber(amount);
    return h('div', { class: `sum-cell ${cls}` },
      h('div', { class: 'stat-label' }, name),
      h('div', { class: `stat-value${text.length > 13 ? ' longest' : text.length > 10 ? ' long' : ''}` }, text, h('span', { class: 'visually-hidden' }, '원')));
  };
  return h('div', { class: 'stats' },
    h('div', { class: 'sum-hero stat-saving' },
      h('div', { class: 'sum-head' }, h('span', { class: 'stat-label' }, label), h('span', null, note)),
      h('div', { class: `stat-value${s.saving >= 1e10 ? ' long' : ''}` }, formatNumber(s.saving), h('span', { class: 'sum-won' }, '원'))),
    h('div', { class: 'sum-row' },
      cell('수입', s.income, 'stat-income'),
      cell('지출', s.expense, 'stat-expense'),
      cell('잔액', s.balance, s.balance < 0 ? 'stat-balance negative' : 'stat-balance')));
}

export function barRow({ icon, label, amount, pct, color, showPct = true }) {
  return h('li', { class: 'bar-row' },
    h('div', { class: 'bar-head' },
      h('span', { class: 'bar-name' }, icon ? h('span', { class: 'bar-icon', 'aria-hidden': 'true' }, icon) : null, label),
      h('span', { class: 'bar-amount' }, formatWon(amount), showPct ? h('span', { class: 'bar-pct' }, formatPct(pct)) : null),
    ),
    h('div', { class: 'bar-track' },
      h('div', { class: 'bar-fill', style: { width: `${Math.max(0, Math.min(100, pct))}%`, background: color || '' } }),
    ),
  );
}

export function section(title, ...body) {
  return h('section', { class: 'panel' }, h('h2', { class: 'panel-title' }, title), ...body);
}

export function renderDashboard(ctx, root) {
  const { store, state } = ctx;
  const settings = store.getSettings();
  const s = summarize(store.getTransactions(state.month), settings);
  const name = (m) => settings.members[m].name;

  root.append(
    h('header', { class: 'topbar topbar-gear' }, monthPicker(ctx),
      h('button', { type: 'button', class: 'icon-btn gear', 'data-tab': 'settings', 'aria-label': '설정', onclick: () => ctx.setTab('settings') }, '⚙️')),
    syncBadge(ctx),
    vaultBanner(ctx) || joinBanner(ctx) || '',
    summary(s, state.month),
  );

  if (s.count === 0) {
    root.append(h('div', { class: 'empty' },
      h('p', { class: 'empty-title' }, '이 달의 내역이 없어요'),
      h('p', { class: 'empty-desc' }, '아래 ＋ 버튼으로 첫 거래를 입력해 보세요.'),
    ));
    return;
  }

  // 카테고리별 지출 비중
  root.append(section('카테고리별 지출',
    s.categories.length
      ? h('ul', { class: 'bars' }, s.categories.map((c) => barRow({ icon: c.icon, label: c.name, amount: c.amount, pct: c.pct })))
      : h('p', { class: 'muted' }, '이 달 지출이 없어요.'),
  ));

  // 사용자별 지출
  root.append(section('사용자별 지출',
    h('ul', { class: 'bars' }, s.memberExpense.map((r) => barRow({
      label: name(r.member), amount: r.amount, pct: r.pct, color: settings.members[r.member].color,
    }))),
  ));

  // 고정 vs 변동
  const fixedW = s.expense ? (s.fixedExpense * 100) / s.expense : 0;
  root.append(section('고정 · 변동 지출',
    h('div', { class: 'split-track', role: 'img', 'aria-label': `고정 ${formatPct(s.fixedPct)}` },
      h('div', { class: 'split-fixed', style: { width: `${fixedW}%` } }),
    ),
    h('dl', { class: 'kv' },
      h('div', {}, h('dt', {}, h('span', { class: 'dot dot-fixed' }), '고정지출'), h('dd', {}, formatWon(s.fixedExpense), ' ', h('span', { class: 'muted' }, `(${formatPct(s.fixedPct)})`))),
      h('div', {}, h('dt', {}, h('span', { class: 'dot dot-variable' }), '변동지출'), h('dd', {}, formatWon(s.variableExpense))),
    ),
  ));

  // 수입·저축 사용자별
  root.append(section('사용자별 수입 · 저축',
    h('table', { class: 'mini-table' },
      h('thead', {}, h('tr', {}, h('th', {}, ''), MEMBERS.map((m) => h('th', { scope: 'col' }, name(m))))),
      h('tbody', {},
        h('tr', {}, h('th', { scope: 'row' }, '수입'), MEMBERS.map((m) => h('td', {}, formatWon(s.byMember.income[m])))),
        h('tr', {}, h('th', { scope: 'row' }, '저축'), MEMBERS.map((m) => h('td', {}, formatWon(s.byMember.saving[m])))),
      ),
    ),
  ));
}
