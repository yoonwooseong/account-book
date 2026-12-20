// SC-2 내역 목록 (B-003)
import { h, monthPicker, memberBadge, categoryInfo } from './dom.js';
import { syncBadge } from './syncstatus.js';
import { compareForDisplay, formatDateHeader, formatSignedAmount, formatWon, MEMBERS, TYPE_LABEL } from '../model.js';

function segmented(label, options, value, onChange) {
  return h('div', { class: 'filter-row', role: 'group', 'aria-label': label },
    options.map(([v, text]) => h('button', {
      type: 'button',
      class: `chip-btn${v === value ? ' active' : ''}`,
      'aria-pressed': v === value ? 'true' : 'false',
      onclick: () => onChange(v),
    }, text)),
  );
}

export function renderList(ctx, root) {
  const { store, state } = ctx;
  const settings = store.getSettings();
  const all = store.getTransactions(state.month);
  const { type, member } = state.filters;

  const setFilter = (patch) => {
    Object.assign(state.filters, patch);
    ctx.render();
  };

  root.append(
    h('header', { class: 'topbar' }, monthPicker(ctx)),
    syncBadge(ctx),
    h('div', { class: 'filters' },
      segmented('구분 필터', [['all', '전체'], ['expense', '지출'], ['income', '수입'], ['saving', '저축']], type, (v) => setFilter({ type: v })),
      segmented('사용자 필터', [['all', '전체'], ...MEMBERS.map((m) => [m, settings.members[m].name])], member, (v) => setFilter({ member: v })),
    ),
  );

  if (all.length === 0) {
    root.append(h('div', { class: 'empty' },
      h('p', { class: 'empty-title' }, '이 달의 내역이 없어요'),
      h('p', { class: 'empty-desc' }, '아래 ＋ 버튼을 눌러 거래를 입력해 보세요.'),
    ));
    return;
  }

  const items = all
    .filter((t) => (type === 'all' || t.type === type) && (member === 'all' || t.member === member))
    .sort(compareForDisplay);

  if (items.length === 0) {
    root.append(h('div', { class: 'empty' }, h('p', { class: 'empty-title' }, '조건에 맞는 내역이 없어요')));
    return;
  }

  const groups = [];
  for (const t of items) {
    const last = groups[groups.length - 1];
    if (last && last.date === t.date) last.items.push(t);
    else groups.push({ date: t.date, items: [t] });
  }

  const list = h('div', { class: 'tx-groups' });
  for (const g of groups) {
    const dayExpense = g.items.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount, 0);
    list.append(h('section', { class: 'tx-group' },
      h('h3', { class: 'tx-date' },
        h('span', {}, formatDateHeader(g.date)),
        dayExpense > 0 ? h('span', { class: 'tx-day-total' }, `지출 ${formatWon(dayExpense)}`) : null,
      ),
      h('ul', { class: 'tx-list' }, g.items.map((t) => txRow(ctx, settings, t))),
    ));
  }
  root.append(list);
}

function txRow(ctx, settings, t) {
  const c = categoryInfo(settings, t.category);
  return h('li', {},
    h('button', {
      type: 'button',
      class: 'tx-row',
      'aria-label': `${TYPE_LABEL[t.type]} ${c.name} ${t.memo || ''} ${formatSignedAmount(t)} 수정`,
      onclick: () => ctx.openEntry({ tx: t, month: ctx.state.month }),
    },
      h('span', { class: 'tx-icon', 'aria-hidden': 'true' }, c.icon),
      h('span', { class: 'tx-main' },
        h('span', { class: 'tx-title' }, t.memo || c.name),
        h('span', { class: 'tx-meta' },
          t.memo ? h('span', { class: 'tx-cat' }, c.name) : null,
          memberBadge(settings, t.member),
          t.fixed ? h('span', { class: 'badge badge-fixed' }, '고정') : null,
        ),
      ),
      h('span', { class: `tx-amount amount-${t.type}` }, formatSignedAmount(t)),
    ),
  );
}
