// 목표·자산 입력 시트 (B-047). parts.goal: 이름·금액·날짜, parts.assets: 항목별 자산과 대출
import { h } from './dom.js';
import { currentMonth, formatWon, groupDigits, parseAmountInput, todayLocal } from '../model.js';
import { ASSETS, GOAL_NAME_MAX, checkGoal, currentAssets, formatShort, netOf, readGoal } from '../goal.js';

const NAMES = ['내 집 마련', '전세 자금', '여행', '비상금', '자동차'];

/** 빈칸은 0원 */
function amountField(id, label, value, onChange) {
  const input = h('input', {
    id, class: 'input', type: 'text', inputmode: 'numeric', autocomplete: 'off', enterkeyhint: 'next', placeholder: '0',
    value: value ? groupDigits(String(value)) : '', 'aria-describedby': `${id}-hint`,
  });
  const hint = h('div', { id: `${id}-hint`, class: 'goal-hint' });
  const read = () => {
    const r = parseAmountInput(input.value);
    const zero = r.empty || /^0+$/.test(input.value.replace(/,/g, ''));
    return { value: zero ? 0 : r.value, error: zero ? '' : r.error || '' };
  };
  const paint = () => {
    const r = read();
    hint.textContent = r.error || (r.value >= 10000 ? formatShort(r.value) : '');
    hint.classList.toggle('field-error', !!r.error);
  };
  input.addEventListener('input', () => {
    const digits = input.value.replace(/\D/g, '');
    const tail = input.value.slice(input.selectionStart).replace(/\D/g, '').length; // 커서 뒤 숫자 수를 지킨다
    input.value = groupDigits(digits);
    let pos = input.value.length;
    for (let n = 0; pos > 0 && n < tail; pos -= 1) if (/\d/.test(input.value[pos - 1])) n += 1;
    input.setSelectionRange(pos, pos);
    paint();
    onChange();
  });
  paint();
  return { read, input, el: h('div', { class: 'goal-field' }, h('label', { class: 'field-label', for: id }, label), input, hint) };
}

export function openGoalSheet(ctx, parts) {
  const { store } = ctx;
  if (!store.getDevice().me) return;
  const today = todayLocal();
  const goal = readGoal(store.getSettings());
  const now = goal ? currentAssets(goal, store.getAllTransactions(), today) : null;
  const back = document.activeElement;

  const name = h('input', { id: 'goal-name', class: 'input', type: 'text', maxlength: String(GOAL_NAME_MAX * 2), autocomplete: 'off', enterkeyhint: 'next', value: goal ? goal.name : NAMES[0] });
  const due = h('input', { id: 'goal-due', class: 'input', type: 'month', min: currentMonth(), value: (goal && goal.due) || '', placeholder: '2030-12' });
  const total = h('p', { class: 'goal-total', role: 'status' });
  const paintTotal = () => { total.textContent = `합계 ${formatWon(netOf(readAssets(), loan.read().value || 0))}`; };
  const amount = amountField('goal-amount', '목표 금액', goal ? goal.amount : 0, () => {});
  const fields = ASSETS.map((a) => [a.id, amountField(`goal-${a.id}`, `${a.icon} ${a.name}`, now ? now.assets[a.id] : 0, paintTotal)]);
  const loan = amountField('goal-loan', '🏦 대출 (남은 금액, 합계에서 빼요)', goal ? goal.loan : 0, paintTotal);
  function readAssets() { return Object.fromEntries(fields.map(([id, f]) => [id, f.read().value || 0])); }
  const error = h('div', { class: 'field-error', role: 'alert' });

  const save = () => {
    const used = [...(parts.goal ? [amount] : []), ...(parts.assets ? [...fields.map(([, f]) => f), loan] : [])];
    const wrong = used.find((f) => f.read().error);
    if (wrong) { wrong.input.focus(); return; }
    const patch = {};
    if (parts.goal) Object.assign(patch, { name: name.value.trim(), amount: amount.read().value, due: due.value.trim() || null });
    if (parts.assets) Object.assign(patch, { assets: readAssets(), loan: loan.read().value, at: today });
    const problem = checkGoal({ ...goal, ...patch });
    if (problem) { error.textContent = problem; error.scrollIntoView({ block: 'nearest' }); return; }
    if (!ctx.safely(() => store.saveGoal(patch, { me: store.getDevice().me }))) return;
    close();
    ctx.render();
    ctx.toast(goal ? '저장했어요' : '목표를 정했어요. 함께 모아 봐요!');
  };
  const remove = () => {
    if (!window.confirm('목표와 입력한 자산 금액을 지울까요? 가계부 내역은 그대로예요.')) return;
    if (!ctx.safely(() => store.deleteGoal({ me: store.getDevice().me }))) return;
    close();
    ctx.render();
    ctx.toast('목표를 지웠어요');
  };

  const sheet = h('div', { class: 'sheet goal-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'goal-sheet-title', tabindex: '-1' },
    h('div', { class: 'sheet-header' },
      h('button', { type: 'button', class: 'sheet-cancel', onclick: () => close() }, '취소'),
      h('h1', { id: 'goal-sheet-title', class: 'sheet-title' }, !goal ? '목표 정하기' : parts.goal ? '목표 수정' : '금액 맞추기'),
      h('button', { type: 'button', class: 'sheet-save', onclick: save }, '저장')),
    h('div', { class: 'sheet-body' },
      parts.goal ? [
        h('label', { class: 'field-label', for: 'goal-name' }, '목표 이름'), name,
        h('div', { class: 'goal-chips' }, NAMES.map((n) => h('button', { type: 'button', class: 'btn btn-small', onclick: () => { name.value = n; } }, n))),
        amount.el,
        h('label', { class: 'field-label', for: 'goal-due' }, '언제까지 (선택)'), due,
      ] : null,
      parts.assets ? [
        h('h2', { class: 'goal-part' }, '지금 자산'),
        h('p', { class: 'muted small' }, '오늘까지의 금액을 있는 것만 넣어 주세요. 내일 날짜부터 기록하는 저축·투자는 자동으로 더해져요. 통장에서 곧 저축할 돈은 빼고 넣어야 두 번 더해지지 않아요.'),
        fields.map(([, f]) => f.el), loan.el, total,
      ] : null,
      error,
      h('div', { class: 'sheet-actions' },
        h('button', { type: 'button', class: 'btn btn-primary btn-block', onclick: save }, '저장'),
        goal && parts.goal ? h('button', { type: 'button', class: 'btn btn-danger btn-block', onclick: remove }, '목표 지우기') : null)));
  const onKey = (e) => {
    if (e.key === 'Escape') { close(); return; }
    if (e.key !== 'Tab') return; // 뒤 화면으로 나가지 않게
    const list = [...sheet.querySelectorAll('input, button')];
    const at = list.indexOf(document.activeElement);
    if (e.shiftKey ? at <= 0 : at === list.length - 1) {
      e.preventDefault();
      list[e.shiftKey ? list.length - 1 : 0].focus();
    }
  };
  sheet.addEventListener('input', () => { error.textContent = ''; });
  function close() {
    document.removeEventListener('keydown', onKey);
    document.body.classList.remove('sheet-open');
    sheet.remove();
    if (back && back.isConnected) back.focus({ preventScroll: true });
  }
  document.addEventListener('keydown', onKey);
  document.body.append(sheet);
  document.body.classList.add('sheet-open');
  paintTotal();
  sheet.focus({ preventScroll: true });
}
