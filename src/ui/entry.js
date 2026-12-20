// SC-3 거래 입력/수정 (B-002). 전체화면 시트.
import { h, clear, categoryInfo } from './dom.js';
import {
  TYPES, TYPE_LABEL, MEMBERS, MEMO_MAX,
  todayLocal, daysAgoLocal, monthOf, isValidDate, formatMonthLabel, formatNumber,
  parseAmountInput, groupDigits, categoryUsage, sortCategories, recentTemplates,
} from '../model.js';
import { suggestCategory } from '../import/suggest.js';

let openSheet = null;

export function closeEntry() {
  if (openSheet) openSheet.close();
}

export function isEntryOpen() {
  return !!openSheet;
}

let closedListener = null;
/** 시트가 닫힐 때 호출 (동기화로 받은 변경을 시트를 닫은 뒤 반영하기 위함) */
export function onEntryClosed(fn) {
  closedListener = fn;
}

/**
 * opts: { tx?: 거래(수정 모드), month?: 거래가 속한 월, prefill?: { memo, amount, date, type } (불러오기의 인식 못 한 줄) }
 * 반드시 사용자 탭 핸들러 안에서 동기적으로 호출해야 iOS 에서 금액 칸 키보드가 뜬다.
 */
export function openEntry(ctx, { tx = null, month = null, prefill = null } = {}) {
  closeEntry();
  const { store } = ctx;
  const settings = store.getSettings();
  const me = store.getDevice().me || 'husband';
  const editing = !!tx;
  const allTx = store.getAllTransactions();
  const since = daysAgoLocal(30);

  const pre = !tx && prefill ? prefill : null;
  const form = {
    type: tx ? tx.type : (pre && TYPES.includes(pre.type) ? pre.type : 'expense'),
    category: tx ? tx.category : null,
    member: tx ? tx.member : me,
    fixed: tx ? !!tx.fixed : false,
  };

  // ---------- 요소 ----------
  const saveTop = h('button', { type: 'button', class: 'sheet-save' }, '저장');
  const saveBottom = h('button', { type: 'button', class: 'btn btn-primary btn-block' }, '저장');
  const amountInput = h('input', {
    id: 'amount', class: 'amount-input', type: 'text', inputmode: 'numeric', autocomplete: 'off',
    enterkeyhint: 'done', placeholder: '0', 'aria-describedby': 'amount-error',
    value: tx ? groupDigits(String(tx.amount)) : (pre && Number.isInteger(pre.amount) ? groupDigits(String(pre.amount)) : ''),
  });
  const amountError = h('p', { id: 'amount-error', class: 'field-error', 'aria-live': 'polite' });
  const typeTabs = h('div', { class: 'type-tabs', role: 'tablist', 'aria-label': '구분' });
  const recentBox = h('div', { class: 'recent' });
  const catBox = h('div', { class: 'cat-grid', role: 'radiogroup', 'aria-label': '카테고리' });
  const catError = h('p', { class: 'field-error', 'aria-live': 'polite' });
  const memberSeg = h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': '사용자' });
  const dateInput = h('input', { id: 'date', class: 'input', type: 'date', value: tx ? tx.date : (pre && isValidDate(pre.date) ? pre.date : todayLocal()), required: true });
  const dateError = h('p', { class: 'field-error', 'aria-live': 'polite' });
  const fixedInput = h('input', { id: 'fixed', type: 'checkbox', class: 'switch', checked: form.fixed });
  const fixedLabel = h('label', { for: 'fixed', class: 'switch-label' });
  const memoInput = h('input', {
    id: 'memo', class: 'input', type: 'text', maxlength: String(MEMO_MAX), placeholder: '예: 스타벅스',
    autocomplete: 'off', enterkeyhint: 'done', value: tx ? tx.memo || '' : (pre ? String(pre.memo || '').slice(0, MEMO_MAX) : ''),
  });

  /** 입력 중인 금액·메모가 있으면 버릴지 확인 (Sprint 3 리뷰 🟢-4). true 면 진행 */
  function confirmDiscard() {
    if (!amountInput.value.trim() && !memoInput.value.trim()) return true;
    return window.confirm('입력 중인 내용이 사라져요. 계속할까요?');
  }

  // ---------- 렌더 조각 ----------
  function renderTypeTabs() {
    clear(typeTabs);
    for (const t of TYPES) {
      typeTabs.append(h('button', {
        type: 'button', role: 'tab', class: `type-tab type-${t}${form.type === t ? ' active' : ''}`,
        'aria-selected': form.type === t ? 'true' : 'false',
        onclick: () => setType(t),
      }, TYPE_LABEL[t]));
    }
  }

  function visibleCategories() {
    const list = settings.categories.filter((c) => c.type === form.type && (!c.hidden || c.id === form.category));
    const sorted = sortCategories(list, categoryUsage(allTx, form.type, since));
    if (form.category && !sorted.some((c) => c.id === form.category)) {
      const info = categoryInfo(settings, form.category);
      if (info.unknown) sorted.unshift(info);
    }
    return sorted;
  }

  function renderCategories() {
    clear(catBox);
    for (const c of visibleCategories()) {
      const selected = c.id === form.category;
      catBox.append(h('button', {
        type: 'button', role: 'radio', class: `cat-chip${selected ? ' active' : ''}`,
        'aria-checked': selected ? 'true' : 'false',
        onclick: () => selectCategory(c),
      }, h('span', { class: 'cat-icon', 'aria-hidden': 'true' }, c.icon), h('span', { class: 'cat-name' }, c.name)));
    }
  }

  function renderRecent() {
    clear(recentBox);
    if (editing) return;
    const items = recentTemplates(allTx, form.type, 5);
    if (!items.length) return;
    recentBox.append(h('div', { class: 'field-label' }, '최근 항목'));
    const row = h('div', { class: 'recent-row' });
    for (const t of items) {
      const c = categoryInfo(settings, t.category);
      row.append(h('button', { type: 'button', class: 'recent-chip', onclick: () => applyRecent(t) },
        h('span', { 'aria-hidden': 'true' }, c.icon), ' ', t.memo || c.name, ' ',
        h('span', { class: 'recent-amount' }, formatNumber(t.amount))));
    }
    recentBox.append(row);
  }

  function renderMembers() {
    clear(memberSeg);
    for (const m of MEMBERS) {
      const on = form.member === m;
      memberSeg.append(h('button', {
        type: 'button', role: 'radio', class: `seg-btn${on ? ' active' : ''}`,
        'aria-checked': on ? 'true' : 'false',
        style: on ? { background: settings.members[m].color, borderColor: settings.members[m].color } : null,
        onclick: () => { form.member = m; renderMembers(); },
      }, settings.members[m].name));
    }
  }

  function renderFixedLabel() {
    fixedLabel.textContent = `고정 ${TYPE_LABEL[form.type]} (매달 반복되는 성격)`;
  }

  // ---------- 상태 변경 ----------
  function setType(t) {
    if (form.type === t) return;
    form.type = t;
    const c = form.category ? settings.categories.find((x) => x.id === form.category) : null;
    if (!c || c.type !== t) form.category = null;
    renderTypeTabs();
    renderCategories();
    renderRecent();
    renderFixedLabel();
    validate(false);
  }

  function selectCategory(c) {
    form.category = c.id;
    form.fixed = !!c.fixedDefault;
    fixedInput.checked = form.fixed;
    renderCategories();
    validate(false);
  }

  function applyRecent(t) {
    form.category = t.category;
    form.member = t.member;
    form.fixed = !!t.fixed;
    fixedInput.checked = form.fixed;
    amountInput.value = groupDigits(String(t.amount));
    memoInput.value = t.memo || '';
    dateInput.value = todayLocal();
    renderCategories();
    renderMembers();
    validate(false);
  }

  /** 입력 중 천 단위 콤마. 숫자·콤마 외 문자가 있으면 그대로 두고 오류 표시 */
  function onAmountInput() {
    const raw = amountInput.value;
    if (/^[\d,]*$/.test(raw)) {
      const caret = amountInput.selectionStart == null ? raw.length : amountInput.selectionStart;
      const digits = raw.replace(/\D/g, '');
      const stripped = digits.replace(/^0+(?=\d)/, '');
      let before = raw.slice(0, caret).replace(/\D/g, '').length - (digits.length - stripped.length);
      if (before < 0) before = 0;
      const formatted = groupDigits(stripped);
      if (formatted !== raw) {
        amountInput.value = formatted;
        let pos = 0;
        let seen = 0;
        while (pos < formatted.length && seen < before) {
          if (/\d/.test(formatted[pos])) seen += 1;
          pos += 1;
        }
        try { amountInput.setSelectionRange(pos, pos); } catch (_) { /* 일부 브라우저 미지원 */ }
      }
    }
    validate(false);
  }

  /** 저장 가능 여부 계산. showAll=true 면 비어 있는 필수값도 안내 */
  function validate(showAll) {
    const amt = parseAmountInput(amountInput.value);
    amountError.textContent = amt.error || (showAll && amt.empty ? '금액을 입력하세요.' : '');
    const dateOk = isValidDate(dateInput.value);
    dateError.textContent = dateOk ? '' : '날짜를 선택하세요.';
    const catOk = !!form.category;
    catError.textContent = !catOk && (showAll || amt.ok) ? '카테고리를 선택하세요.' : '';
    const ok = amt.ok && dateOk && catOk && memoInput.value.length <= MEMO_MAX;
    saveTop.disabled = !ok;
    saveBottom.disabled = !ok;
    return ok ? amt.value : null;
  }

  function onSave() {
    const amount = validate(true);
    if (amount == null) return;
    const date = dateInput.value;
    let saved = null;
    const ok = ctx.safely(() => {
      saved = store.saveTransaction({
        id: editing ? tx.id : undefined,
        date,
        type: form.type,
        amount,
        category: form.category,
        member: form.member,
        memo: memoInput.value,
        fixed: fixedInput.checked,
      }, { me, originalMonth: editing ? month : null });
    });
    if (!ok || !saved) return;
    learnFromManual(saved);
    const ym = monthOf(saved.date);
    close();
    const where = ym !== ctx.state.month ? `${formatMonthLabel(ym)}에 ` : '';
    ctx.toast(`${where}${editing ? '수정했어요' : '저장했어요'}`);
    ctx.render();
  }

  /** B-014: memo 가 있고 추천과 다른 카테고리를 골랐으면 가맹점 규칙으로 학습 (실패해도 거래 저장은 유지) */
  function learnFromManual(t) {
    if (!t.memo) return;
    const sug = suggestCategory(store.getSettings(), t.memo, t.type);
    if (sug.category === t.category) return;
    try {
      store.learnRules([{ merchant: t.memo, type: t.type, category: t.category }], { me });
    } catch (e) {
      console.warn('[entry] 카테고리 규칙을 저장하지 못했어요', e && e.name);
    }
  }

  function onDelete() {
    if (!window.confirm('이 거래를 삭제할까요?')) return;
    const ok = ctx.safely(() => store.deleteTransaction(tx.id, month, { me }));
    if (!ok) return;
    close();
    ctx.toast('삭제했어요');
    ctx.render();
  }

  // ---------- 이벤트 ----------
  saveTop.addEventListener('click', onSave);
  saveBottom.addEventListener('click', onSave);
  amountInput.addEventListener('input', onAmountInput);
  amountInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); amountInput.blur(); } });
  memoInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); memoInput.blur(); } });
  memoInput.addEventListener('input', () => validate(false));
  dateInput.addEventListener('input', () => validate(false));
  dateInput.addEventListener('change', () => validate(false));
  fixedInput.addEventListener('change', () => { form.fixed = fixedInput.checked; });

  // ---------- 조립 ----------
  const sheet = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'sheet-title' },
    h('div', { class: 'sheet-header' },
      h('button', { type: 'button', class: 'sheet-cancel', onclick: () => close() }, '취소'),
      h('h1', { id: 'sheet-title', class: 'sheet-title' }, editing ? '거래 수정' : '새 거래'),
      saveTop,
    ),
    h('div', { class: 'sheet-body' },
      editing ? null : h('div', { class: 'sheet-quick' },
        h('button', {
          type: 'button', class: 'btn btn-small sheet-camera',
          // 카메라를 먼저 동기 실행(iOS 사용자 제스처 유지). 결과는 불러오기 화면에서 이어진다
          onclick: () => { if (confirmDiscard()) ctx.openCamera({ capture: true }); },
        }, '📷 카메라로 찍기'),
        h('button', {
          type: 'button', class: 'link-btn sheet-import-link',
          onclick: () => { if (!confirmDiscard()) return; close(); ctx.goImport(); },
        }, '여러 건 한 번에 등록 →'),
      ),
      typeTabs,
      h('div', { class: 'amount-field' },
        h('label', { for: 'amount', class: 'visually-hidden' }, '금액'),
        amountInput,
        h('span', { class: 'amount-unit', 'aria-hidden': 'true' }, '원'),
      ),
      amountError,
      recentBox,
      h('div', { class: 'field-label' }, '카테고리'),
      catBox,
      catError,
      h('div', { class: 'field-label' }, '사용자'),
      memberSeg,
      h('label', { for: 'date', class: 'field-label' }, '날짜'),
      dateInput,
      dateError,
      h('div', { class: 'switch-row' }, fixedLabel, fixedInput),
      h('label', { for: 'memo', class: 'field-label' }, '메모 (선택)'),
      memoInput,
      h('div', { class: 'sheet-actions' },
        saveBottom,
        editing ? h('button', { type: 'button', class: 'btn btn-danger btn-block', onclick: onDelete }, '삭제') : null,
      ),
    ),
  );

  renderTypeTabs();
  renderCategories();
  renderRecent();
  renderMembers();
  renderFixedLabel();
  validate(false);

  // iOS 키보드가 올라오면 보이는 영역(visualViewport)에 시트를 맞춘다 → 저장 버튼이 가려지지 않음
  const vv = window.visualViewport;
  const fit = () => {
    if (!vv) return;
    sheet.style.height = `${vv.height}px`;
    sheet.style.top = `${vv.offsetTop}px`;
  };
  if (vv) {
    vv.addEventListener('resize', fit);
    vv.addEventListener('scroll', fit);
  }
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);

  function close() {
    if (vv) {
      vv.removeEventListener('resize', fit);
      vv.removeEventListener('scroll', fit);
    }
    document.removeEventListener('keydown', onKey);
    sheet.remove();
    document.body.classList.remove('sheet-open');
    if (openSheet && openSheet.el === sheet) openSheet = null;
    if (closedListener) closedListener();
  }

  document.body.append(sheet);
  document.body.classList.add('sheet-open');
  openSheet = { el: sheet, close };
  fit();
  if (!editing) {
    // 사용자 탭 이벤트 안에서 동기 포커스 → iOS 에서 숫자 키패드 표시
    amountInput.focus({ preventScroll: true });
  }
}
