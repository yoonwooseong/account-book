// 작은 DOM 도우미. 사용자 입력(메모 등)은 항상 textContent 로 넣는다(innerHTML 금지).
import { addMonths, currentMonth, formatMonthLabel } from '../model.js';

const PROPS = new Set(['value', 'checked', 'disabled', 'selected', 'hidden']);

export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (PROPS.has(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children) {
    if (c == null || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else if (c instanceof Node) el.appendChild(c);
    else el.appendChild(document.createTextNode(String(c)));
  }
}

export function clear(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
}

let toastTimer = null;
/**
 * 토스트. action = { label, onClick } 이면 버튼이 붙고, duration 0 이면 닫힐 때까지 유지.
 */
export function toast(message, { type = 'info', duration = 2600, action = null } = {}) {
  const el = document.getElementById('toast');
  if (!el) return;
  clear(el);
  el.append(document.createTextNode(message));
  if (action) {
    el.append(h('button', {
      type: 'button',
      class: 'toast-action',
      onclick: () => {
        el.className = 'toast';
        action.onClick();
      },
    }, action.label));
  }
  el.className = `toast show${type === 'error' ? ' toast-error' : ''}${action ? ' toast-has-action' : ''}`;
  clearTimeout(toastTimer);
  if (duration > 0) toastTimer = setTimeout(() => { el.className = 'toast'; }, duration);
}

/** ◀ 2026년 12월 ▶ — 대시보드·내역 공용 */
export function monthPicker(ctx) {
  const ym = ctx.state.month;
  const isCurrent = ym === currentMonth();
  return h('div', { class: 'month-picker' },
    h('button', { type: 'button', class: 'icon-btn', 'aria-label': '이전 달', onclick: () => ctx.setMonth(addMonths(ym, -1)) }, '◀\uFE0E'),
    h('button', {
      type: 'button',
      class: 'month-label',
      'aria-live': 'polite',
      title: isCurrent ? '' : '이번 달로 이동',
      onclick: () => ctx.setMonth(currentMonth()),
    }, formatMonthLabel(ym), isCurrent ? null : h('span', { class: 'month-today' }, '이번 달로')),
    h('button', { type: 'button', class: 'icon-btn', 'aria-label': '다음 달', onclick: () => ctx.setMonth(addMonths(ym, 1)) }, '▶\uFE0E'),
  );
}

export function memberBadge(settings, member) {
  const m = settings.members[member];
  if (!m) return h('span', { class: 'badge' }, member);
  return h('span', { class: 'badge member-badge', style: { background: m.color } }, m.name);
}

export function categoryInfo(settings, id) {
  const c = settings.categories.find((x) => x.id === id);
  if (c) return c;
  return { id, name: `알 수 없음(${id})`, icon: '❔', type: null, fixedDefault: false, order: 999, hidden: false, unknown: true };
}
