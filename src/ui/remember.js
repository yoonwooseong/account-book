// B-045 저장한 뒤 한 번만 묻기: 바꾼 이름을 다음부터도 쓸지, 이름이 같은 지난 내역도 바꿀지
import { h } from './dom.js';
import { findRename } from '../import/rename.js';
import { renameKey } from '../import/normalize.js';
import { renameNotice, arrow, short } from './rename.js';

let openBox = null;

const forNames = (list, renames, nameOf) => {
  const keys = new Set(renames.map((r) => renameKey(r.original)));
  return list.filter((x) => keys.has(renameKey(nameOf(x))));
};
/** 이름을 바꾼 가게의 학습은 "다음부터도"를 고른 뒤에만 저장한다 → [바로 저장할 것, 물어본 뒤 저장할 것] */
export function splitLearn(learn, renames) {
  const later = new Set(forNames(learn, renames, (l) => l.merchant));
  return [learn.filter((l) => !later.has(l)), [...later]];
}

/**
 * 거래를 저장한 뒤 부른다. saved: '2건 저장했어요', renames·cats: rowsToSave 형식, learn: splitLearn 의 뒤쪽, skip: 방금 저장한 거래 id
 * 이름을 바꿨으면 시트 1번, 카테고리만 바꿨고 이름이 같은 지난 내역이 있으면 확인창 1번, 둘 다 아니면 토스트만.
 */
export function finishSave(ctx, { saved, renames = [], cats = [], learn = [], me, skip = [] }) {
  const { store } = ctx;
  const now = store.getSettings();
  const asks = renames.filter((r) => findRename(now, r.original) !== r.name);
  const waiting = forNames(learn, asks, (l) => l.merchant);
  const ready = learn.filter((l) => !waiting.includes(l)); // 그사이 같은 이름 규칙이 동기화돼 물을 필요가 없어진 가게
  if (ready.length) ctx.safely(() => store.learnRules(ready, { me }));
  if (asks.length) { openAsk(ctx, { saved, renames: asks, cats, learn: waiting, me, skip }); return; }
  const n = cats.length ? store.previewPast({ cats }, skip) : 0;
  if (n && window.confirm(`${saved}. 이름이 같은 다른 내역 ${n.toLocaleString('ko-KR')}건의 카테고리도 바꿀까요?\n\n${catLines(now, cats)}`)) {
    let done = null;
    if (!ctx.safely(() => { done = store.changePast({ cats }, { me, skip }); })) return;
    ctx.render();
    ctx.toast(`${saved} · 다른 ${done}건도 바꿨어요`);
    return;
  }
  ctx.toast(saved);
}

function catLines(settings, cats) {
  const name = (id) => { const c = settings.categories.find((x) => x.id === id); return c ? c.name : id; };
  const lines = cats.slice(0, 5).map((c) => `"${short(c.names[0])}" → ${name(c.to)}`);
  if (cats.length > 5) lines.push(`외 ${cats.length - 5}가지`);
  return lines.join('\n');
}

function openAsk(ctx, { saved, renames, cats, learn, me, skip }) {
  if (openBox) openBox();
  const { store } = ctx;
  const checks = renames.map(() => h('input', { type: 'checkbox', checked: true }));
  const chosen = () => renames.filter((r, i) => checks[i].checked);
  // 이름도 바꾼 가게의 카테고리는 그 이름을 골랐을 때만, 카테고리만 바꾼 가게는 따로 체크한다
  const past = () => ({ renames: chosen(), cats: forNames(cats, chosen(), (c) => c.original) });
  const tied = forNames(cats, renames, (c) => c.original);
  const others = cats.filter((c) => !tied.includes(c));
  const otherCount = others.length ? store.previewPast({ cats: others }, skip) : 0;
  const otherBox = h('input', { type: 'checkbox' });
  const pastBox = h('input', { type: 'checkbox' });
  const pastText = h('span', null);
  const pastRow = h('label', { class: 'ask-row ask-past' }, pastBox, pastText);
  const yes = h('button', { type: 'button', class: 'btn btn-primary' }, '다음부터도 적용');
  const no = h('button', { type: 'button', class: 'btn' }, '이번만');
  const paint = () => {
    const on = chosen().length > 0;
    const n = on ? store.previewPast(past(), skip) : 0;
    pastRow.hidden = !n;
    pastText.textContent = `지난 내역 ${n.toLocaleString('ko-KR')}건의 이름${past().cats.length ? '·카테고리' : ''}도 바꾸기`;
    yes.disabled = !on;
  };
  for (const c of checks) c.addEventListener('change', paint);

  const one = renames.length === 1;
  const label = (r) => (r.name ? arrow(r.original, r.name) : `"${short(r.original)}" 이름 바꾸기 그만하기`);
  const box = h('div', { class: 'ask-back' },
    h('div', { class: 'ask', role: 'dialog', tabindex: '-1', 'aria-modal': 'true', 'aria-labelledby': 'ask-title' },
      h('p', { class: 'muted small' }, saved),
      h('h2', { id: 'ask-title', class: 'ask-title' }, '다음에 불러올 때도 이 이름으로 할까요?'),
      h('div', { class: 'ask-list' }, renames.map((r, i) => (one
        ? h('p', { class: 'ask-row' }, label(r))
        : h('label', { class: 'ask-row' }, checks[i], h('span', null, label(r)))))),
      pastRow,
      otherCount ? h('label', { class: 'ask-row ask-past ask-other' }, otherBox,
        h('span', null, `지난 내역 ${otherCount.toLocaleString('ko-KR')}건의 카테고리도 바꾸기\n${catLines(store.getSettings(), others)}`)) : null,
      h('div', { class: 'ask-actions' }, no, yes)));
  const onKey = (e) => {
    if (e.key === 'Escape') { decline(); return; }
    if (e.key !== 'Tab') return; // 뒤 화면으로 나가지 않게
    const list = [...box.querySelectorAll('input, button')].filter((x) => !x.disabled && x.offsetParent);
    const at = list.indexOf(document.activeElement);
    e.preventDefault();
    list[(at + (e.shiftKey ? (at < 0 ? 0 : -1) : 1) + list.length) % list.length].focus();
  };
  function close() {
    document.removeEventListener('keydown', onKey);
    box.remove();
    if (openBox === close) openBox = null;
  }
  function decline() {
    finish([], null);
  }
  function accept() {
    finish(chosen(), pastBox.checked && !pastRow.hidden ? past() : null);
  }
  function finish(names, target) {
    // 카테고리를 먼저: 이름을 바꾼 내역이 같은 이름의 다른 가게로 다시 걸리지 않게
    const jobs = [otherBox.checked ? { cats: others } : null, target].filter(Boolean);
    const before = store.getSettings();
    let done = 0;
    close();
    if (!ctx.safely(() => {
      if (names.length) store.learnRules(forNames(learn, names, (l) => l.merchant), { me, renames: names });
      for (const j of jobs) done += store.changePast(j, { me, skip });
    })) { ctx.render(); return; }
    const notice = renameNotice(before, store.getSettings(), names);
    if (done) ctx.render();
    ctx.toast([saved, done ? `지난 ${done}건도 바꿨어요` : '', names.length ? notice : '이름은 이번만 바꿨어요'].filter(Boolean).join(' · '), { duration: 4500 });
  }
  no.addEventListener('click', decline);
  yes.addEventListener('click', accept);
  document.addEventListener('keydown', onKey);
  document.body.append(box);
  openBox = close;
  paint();
  box.firstChild.focus({ preventScroll: true }); // 버튼에 두면 Enter 를 이어 눌렀을 때 바로 적용된다
}
