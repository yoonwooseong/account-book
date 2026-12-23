// 설정 화면 접기 (Sprint 4.1, B-040). 펼친 칸과 입력하다 만 값은 메모리에만 두고 설정 탭을 떠나면 버린다.
// 화면을 다시 그리기 직전에 capture() 로 DOM 의 상태를 읽어 두고, 새로 그리는 요소가 그 값을 되살린다.
import { h } from './dom.js';

const openState = new Map(); // data-fold 값 → 펼침 여부
const drafts = new Map(); // 입력칸 id → 저장하지 않은 값(토큰·키 포함 → 저장·로그 금지)
const bases = new WeakMap(); // 입력칸 → 저장된 값

export function resetFolds() {
  openState.clear();
  drafts.clear();
}

export function capture(root) {
  for (const el of root.querySelectorAll('details[data-fold]')) openState.set(el.dataset.fold, el.open);
  for (const el of root.querySelectorAll('input[data-keep]')) {
    if (el.value === bases.get(el)) drafts.delete(el.id);
    else drafts.set(el.id, el.value);
  }
}

/** 칸 펼치기. 지금 화면에 있으면 바로, 없으면 다음에 그릴 때 */
export function openFold(id) {
  openState.set(id, true);
  const el = document.querySelector(`details[data-fold="${id}"]`);
  if (el) el.open = true;
}

/** 안쪽 도움말 등 details 의 펼침 상태 되살리기 */
export function keepOpen(el, key, initial = false) {
  el.dataset.fold = key;
  el.open = openState.has(key) ? openState.get(key) : initial;
  return el;
}

/** 입력하다 만 값 되살리기 (id 필요) */
export function keepInput(input) {
  bases.set(input, input.value);
  input.setAttribute('data-keep', '');
  if (drafts.has(input.id)) input.value = drafts.get(input.id);
  return input;
}

/** 저장한 입력칸: 남겨 둔 값을 버린다. 그 사이 화면을 다시 그렸어도 지금 보이는 칸을 비운다 */
export function dropDrafts(...ids) {
  for (const id of ids) {
    drafts.delete(id);
    const el = document.getElementById(id);
    if (el && bases.has(el)) el.value = bases.get(el);
  }
}

/** 화면을 다시 그리지 않고 저장된 값만 바꿈 */
export function setSaved(input, value) {
  input.value = value;
  bases.set(input, value);
}

/** 제목 줄 = 제목 + 상태({ text, warn }), 누르면 아래에 내용 */
export function foldPanel(id, title, status, ...children) {
  const state = h('span', { class: 'fold-status', 'data-fold-status': id });
  paintStatus(state, status);
  return keepOpen(h('details', { class: 'panel fold', id },
    h('summary', { class: 'fold-head' }, h('h2', { class: 'fold-title' }, title), ' ', state),
    h('div', { class: 'fold-body' }, ...children)), id);
}

function paintStatus(el, { text, warn = false }) {
  if (el.textContent !== text) el.textContent = text;
  el.classList.toggle('fold-warn', warn);
}

export function setFoldStatus(id, status) {
  const el = document.querySelector(`[data-fold-status="${id}"]`);
  if (el) paintStatus(el, status);
}
