// SC-5 불러오기 (B-012): 붙여넣기 / 사진으로 올리기(B-030) → 검토 화면 → 일괄 저장.
// 검토 중인 상태는 모듈에 보관해서, 동기화 등으로 화면을 다시 그려도 사라지지 않는다.
import { h, clear, categoryInfo } from './dom.js';
import {
  TYPES, TYPE_LABEL, MEMBERS, todayLocal, monthOf, formatNumber, formatDateHeader, parseAmountInput, groupDigits,
} from '../model.js';
import { parsePaste, guessFromLine, tossLabel, MAX_PASTE } from '../import/parser.js';
import {
  buildReviewRows, canCheck, retypeRow, setRowCategory, selectionSummary, rowsToSave, FLAG_LABEL,
} from '../import/review.js';
import { analyzeImage, estimateCost, formatCost, MODELS, MAX_IMAGES, ClaudeError } from '../import/claude.js';
import { prepareImage } from '../import/image.js';

/** 네이티브 append 는 null 을 "null" 글자로 넣으므로 걸러서 붙인다 */
const add = (el, ...kids) => el.append(...kids.flat().filter((k) => k != null && k !== false));

const session = {
  draft: '',
  rows: null, // 검토 행[] (null = 입력 화면)
  confirmedNew: false, // 카메라 열기 전 '검토 중 n건 사라짐' 확인을 이미 받음
  unparsed: [],
  source: 'paste',
  costText: '',
  errors: [],
  busy: null, // { done, total, ac }
  previewUrl: null, // 카메라로 찍은 사진(AI 없음): objectURL — 메모리에서만 쓰고 저장·동기화하지 않음
};

/** 찍은 사진 미리보기 해제 (objectURL revoke) */
function clearPreview() {
  if (session.previewUrl) {
    try { URL.revokeObjectURL(session.previewUrl); } catch (_) { /* 무시 */ }
  }
  session.previewUrl = null;
}

function resetSession() {
  clearPreview();
  session.rows = null;
  session.unparsed = [];
  session.costText = '';
  session.errors = [];
}

export function hasPendingReview() {
  return !!(session.rows && session.rows.length) || !!session.busy;
}

/** 불러오기 화면을 떠나도 되는지 (검토 중이면 확인). true 면 떠남 */
export function confirmLeaveImport() {
  if (session.busy) {
    if (!window.confirm('사진 분석 중이에요. 취소하고 나갈까요?')) return false;
    session.busy.ac.abort();
    session.busy = null;
    return true;
  }
  if (!session.rows || !session.rows.length) {
    resetSession(); // 빈 검토·사진 미리보기 정리
    return true;
  }
  if (!window.confirm(`검토 중인 ${session.rows.length}건이 사라져요. 나갈까요?`)) return false;
  resetSession();
  return true;
}

function memberNames(settings) {
  return ['husband', 'wife'].map((m) => settings.members[m] && settings.members[m].name).filter(Boolean);
}

function setReview(ctx, candidates, unparsed, extra = {}) {
  const { store } = ctx;
  const settings = store.getSettings();
  const me = store.getDevice().me || 'joint';
  session.rows = buildReviewRows(candidates, { settings, existing: store.getAllTransactions(), me });
  session.unparsed = unparsed;
  session.source = extra.source || 'paste';
  session.costText = extra.costText || '';
  session.errors = extra.errors || [];
}

function startReview(ctx, candidates, unparsed, extra = {}) {
  setReview(ctx, candidates, unparsed, extra);
  window.scrollTo(0, 0);
  ctx.render();
}

const isOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false;

// ---------- 입력 화면 ----------

function liveTextHelp() {
  return h('details', { class: 'help' },
    h('summary', null, '캡쳐에서 글자 복사하는 법 (라이브 텍스트)'),
    h('ol', { class: 'help-list' },
      h('li', null, '사진 앱에서 토스 거래내역·영수증·카드 문자 캡쳐를 엽니다.'),
      h('li', null, '오른쪽 아래 ', h('strong', null, '라이브 텍스트 버튼'), '을 누르고 글자를 길게 눌러 ', h('strong', null, '모두 선택 → 복사'), '합니다.'),
      h('li', null, '이 화면으로 돌아와 ', h('strong', null, '붙여넣기'), ' 후 ', h('strong', null, '분석하기'), '를 누릅니다. 카드 문자는 메시지 앱에서 바로 복사해도 돼요.'),
    ),
    h('p', { class: 'muted small help-note' }, '라이브 텍스트는 설정 > 일반 > 언어 및 지역에서 켤 수 있어요(iPhone XS 이후, iOS 15 이상). 글자는 기기 밖으로 나가지 않아요.'),
  );
}

function pastePanel(ctx) {
  const ta = h('textarea', {
    id: 'paste-text', class: 'input paste-area', rows: '8', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
    placeholder: '여기에 붙여넣기\n예) [Web발신] 신한카드(1234)승인 …', 'aria-describedby': 'paste-hint',
  });
  ta.value = session.draft;
  const hint = h('p', { id: 'paste-hint', class: 'muted small paste-hint' });
  const updateHint = () => {
    const n = ta.value.length;
    hint.textContent = `${formatNumber(n)} / ${formatNumber(MAX_PASTE)}자`;
    hint.classList.toggle('text-danger', n > MAX_PASTE);
  };
  ta.addEventListener('input', () => { session.draft = ta.value; updateHint(); });
  updateHint();

  const canRead = !!(navigator.clipboard && typeof navigator.clipboard.readText === 'function');
  const pasteBtn = canRead ? h('button', {
    type: 'button', class: 'btn',
    onclick: async () => {
      try {
        const t = await navigator.clipboard.readText();
        if (!t) { ctx.toast('클립보드가 비어 있어요'); return; }
        ta.value = session.draft ? `${session.draft}\n${t}` : t;
        session.draft = ta.value;
        updateHint();
      } catch (_) {
        ctx.toast('클립보드를 읽지 못했어요. 입력칸을 길게 눌러 붙여 넣으세요', { duration: 3500 });
        ta.focus();
      }
    },
  }, '붙여넣기') : null;

  const analyze = () => {
    const text = ta.value;
    if (!text.trim()) { ctx.toast('붙여 넣은 내용이 없어요'); return; }
    if (text.length > MAX_PASTE) { ctx.toast('한 번에 너무 길어요. 나눠서 붙여 주세요', { type: 'error', duration: 4000 }); return; }
    const settings = ctx.store.getSettings();
    const res = parsePaste(text, { today: todayLocal(), memberNames: memberNames(settings) });
    if (!res.candidates.length && !res.unparsed.length) { ctx.toast('인식할 내용이 없어요'); return; }
    ta.blur();
    clearPreview();
    startReview(ctx, res.candidates, res.unparsed, { source: 'paste' });
  };

  const preview = session.previewUrl ? h('div', { class: 'camera-preview' },
    h('img', { src: session.previewUrl, alt: '찍은 사진', class: 'camera-img' }),
    h('ol', { class: 'help-list camera-steps' },
      h('li', null, '사진 속 글자를 ', h('strong', null, '길게 눌러'), ' 선택하고(라이브 텍스트) ', h('strong', null, '모두 선택 → 복사'), '하세요.'),
      h('li', null, '바로 아래 칸에 붙여 넣고 ', h('strong', null, '분석하기'), '를 누르세요.'),
    ),
    h('p', { class: 'muted small' }, '사진은 이 화면에서만 보이고 저장·전송되지 않아요.'),
    h('button', { type: 'button', class: 'btn btn-block', onclick: () => { clearPreview(); ctx.render(); } }, '사진 닫기'),
  ) : null;

  return h('section', { class: 'panel', id: 'paste-panel' },
    h('h2', { class: 'panel-title' }, '① 붙여넣기 (무료)'),
    preview,
    h('p', { class: 'muted small' }, canRead
      ? '토스 거래내역·영수증 캡쳐의 글자, 카드 승인 문자를 복사해 붙여 넣으세요. 여러 건이 섞여 있어도 돼요.'
      : '입력칸을 길게 눌러 붙여 넣으세요. 토스 거래내역·영수증 캡쳐의 글자, 카드 승인 문자가 섞여 있어도 돼요.'),
    h('label', { for: 'paste-text', class: 'visually-hidden' }, '붙여 넣을 텍스트'),
    ta,
    hint,
    h('div', { class: 'btn-row' },
      pasteBtn,
      h('button', { type: 'button', class: 'btn btn-primary', onclick: analyze }, '분석하기'),
    ),
    liveTextHelp(),
  );
}

function photoPanel(ctx) {
  const ai = ctx.store.getAi();
  const panel = h('section', { class: 'panel', 'data-photo-panel': '' },
    h('h2', { class: 'panel-title' }, '② 사진으로 올리기'));
  if (!aiReady(ctx)) {
    add(panel, 
      h('p', { class: 'muted small' }, '영수증을 찍으면 사진이 위에 크게 보여요. 사진 속 글자를 복사해 붙여 넣으면 돼요(무료).'),
      h('div', { class: 'btn-col' },
        h('button', { type: 'button', class: 'btn btn-primary btn-block', onclick: () => openCamera(ctx, { capture: true }) }, '📷 카메라로 찍기'),
        h('button', { type: 'button', class: 'btn btn-block', onclick: () => openCamera(ctx, { capture: false }) }, '사진 앨범에서 선택'),
      ),
      h('p', { class: 'muted small photo-ai-hint' }, '사진만 올려서 자동으로 읽게 하려면 AI 사진 인식을 켜세요(본인 Claude API 키, 캡쳐 1장 약 2원).'),
      h('button', { type: 'button', class: 'btn btn-block', onclick: () => ctx.openAiSettings() }, 'AI 사진 인식 설정에서 켜기'),
    );
    return panel;
  }
  const status = h('p', { class: 'sync-result', 'aria-live': 'polite', 'data-photo-status': '' });
  const online = isOnline();
  const camera = h('button', {
    type: 'button', class: 'btn btn-primary btn-block', disabled: !online || !!session.busy, 'data-photo-pick': '',
    onclick: () => openCamera(ctx, { capture: true }),
  }, '📷 카메라로 찍기');
  const pick = h('button', {
    type: 'button', class: 'btn btn-block', disabled: !online || !!session.busy, 'data-photo-pick': '',
    onclick: () => openCamera(ctx, { capture: false }),
  }, `사진 앨범에서 선택 (최대 ${MAX_IMAGES}장)`);
  const cancel = h('button', {
    type: 'button', class: 'btn btn-block', hidden: !session.busy, 'data-photo-cancel': '',
    onclick: () => { if (session.busy) session.busy.ac.abort(); },
  }, '분석 취소');
  add(panel, 
    h('p', { class: 'muted small' }, `모델: ${(MODELS[ai.model] || {}).label || ai.model}. 고른 사진이 Anthropic 으로 전송돼요. 계좌·카드번호는 가린 뒤 올리세요.`),
    !online ? h('p', { class: 'field-error' }, '오프라인에서는 붙여넣기를 이용하세요') : null,
    status,
    h('div', { class: 'btn-col' }, camera, pick, cancel),
  );
  if (session.busy) status.textContent = `${session.busy.done + 1}/${session.busy.total} 분석 중…`;
  return panel;
}

function setPhotoStatus(text) {
  const el = document.querySelector('[data-photo-status]');
  if (el) { el.textContent = text; el.className = 'sync-result'; }
  for (const pick of document.querySelectorAll('[data-photo-pick]')) pick.disabled = !!session.busy || !isOnline();
  const cancel = document.querySelector('[data-photo-cancel]');
  if (cancel) cancel.hidden = !session.busy;
}

function aiReady(ctx) {
  const ai = ctx.store.getAi();
  return ai.enabled && !!ai.apiKey;
}

// 파일 입력은 body 에 하나씩 두고 재사용한다 → 입력 시트(＋)에서 눌러 시트가 닫혀도 결과를 받을 수 있다
const pickers = {};
let pickerCtx = null;
function picker(capture) {
  const k = capture ? 'camera' : 'album';
  if (pickers[k]) return pickers[k];
  const el = document.createElement('input');
  el.type = 'file';
  el.accept = 'image/*';
  if (capture) el.setAttribute('capture', 'environment'); // 아이폰 후면 카메라 바로 실행
  else el.multiple = true;
  el.className = 'visually-hidden';
  el.tabIndex = -1;
  el.setAttribute('aria-hidden', 'true');
  el.addEventListener('cancel', () => { session.confirmedNew = false; }); // 촬영 취소(지원 브라우저)
  el.addEventListener('change', () => {
    const files = el.files ? [...el.files] : [];
    el.value = '';
    if (files.length && pickerCtx) handlePhotos(pickerCtx, files);
  });
  document.body.append(el);
  pickers[k] = el;
  return el;
}

/** 카메라(capture=true) 또는 앨범 열기. 반드시 탭 핸들러 안에서 동기 호출(iOS) */
export function openCamera(ctx, { capture = true } = {}) {
  if (session.busy) { ctx.toast('사진 분석 중이에요. 끝난 뒤 다시 시도하세요'); return; }
  // 찍기 전에 확인(confirm 은 동기라 click 은 여전히 같은 탭 처리 안) — Sprint 3 리뷰 🟢-2
  if (session.rows && session.rows.length) {
    if (!window.confirm(`검토 중인 ${session.rows.length}건이 사라져요. 새 사진으로 시작할까요?`)) return;
    session.confirmedNew = true;
  }
  pickerCtx = ctx;
  picker(capture).click();
}

/**
 * 찍은/고른 사진 처리.
 * - AI 사진 인식이 켜져 있고 온라인: 축소 → Claude 인식 → 검토 화면
 * - 그 밖: 첫 사진을 붙여넣기 칸 위에 크게 보여 주고 라이브 텍스트 복사 안내(사진은 메모리에서만)
 */
function handlePhotos(ctx, files) {
  // 어느 탭에서 왔든 입력 시트는 닫는다(불러오기 탭에서 ＋ → 카메라, Sprint 3 리뷰 🟡-2)
  if (ctx.closeEntry) ctx.closeEntry();
  const confirmed = session.confirmedNew;
  session.confirmedNew = false;
  if (!confirmed && session.rows && session.rows.length) {
    if (!window.confirm(`검토 중인 ${session.rows.length}건이 사라져요. 새 사진으로 시작할까요?`)) return;
  }
  if (session.rows) resetSession();
  if (ctx.state.tab !== 'import') ctx.goImport();
  if (ctx.state.tab !== 'import') return;
  if (aiReady(ctx) && isOnline()) {
    clearPreview();
    ctx.render();
    runImages(ctx, files);
    return;
  }
  const img = files.find((f) => !f.type || f.type.startsWith('image/'));
  if (!img) { ctx.toast('사진 파일만 올릴 수 있어요'); return; }
  clearPreview();
  session.previewUrl = URL.createObjectURL(img);
  if (aiReady(ctx)) ctx.toast('오프라인이라 AI 인식 대신 글자 복사로 진행해요', { duration: 3500 });
  ctx.render();
  const el = document.getElementById('paste-panel');
  if (el) el.scrollIntoView({ block: 'start' });
}

async function runImages(ctx, files) {
  if (session.busy) return;
  let list = files.filter((f) => !f.type || f.type.startsWith('image/'));
  if (!list.length) { ctx.toast('사진 파일만 올릴 수 있어요'); return; }
  if (list.length > MAX_IMAGES) {
    ctx.toast(`한 번에 ${MAX_IMAGES}장까지예요. 앞의 ${MAX_IMAGES}장만 분석해요`, { duration: 3500 });
    list = list.slice(0, MAX_IMAGES);
  }
  const ai = ctx.store.getAi();
  const settings = ctx.store.getSettings();
  const names = memberNames(settings);
  const today = todayLocal();
  const ac = new AbortController();
  const job = { done: 0, total: list.length, ac };
  session.busy = job;
  const all = [];
  const errors = [];
  const usage = { input: 0, output: 0 };
  let analyzed = 0;
  for (let i = 0; i < list.length; i += 1) {
    if (ac.signal.aborted) break;
    job.done = i;
    setPhotoStatus(`${i + 1}/${list.length} 분석 중…`);
    try {
      const img = await prepareImage(list[i]);
      if (ac.signal.aborted) break;
      const r = await analyzeImage({
        apiKey: ai.apiKey, model: ai.model, imageBase64: img.base64, mediaType: img.mediaType,
        today, settings, memberNames: names, signal: ac.signal, isOnline,
      });
      usage.input += r.usage.input;
      usage.output += r.usage.output;
      analyzed += 1;
      for (const c of r.candidates) {
        if (c.kind === 'toss') tossLabel(c, names);
        all.push(c);
      }
      if (!r.candidates.length) errors.push(`${i + 1}번째 사진: 거래를 찾지 못했어요`);
    } catch (e) {
      if (ac.signal.aborted || (e && e.code === 'aborted')) break;
      const msg = e && (e instanceof ClaudeError || e.name === 'ImageError') ? e.message : '알 수 없는 오류가 났어요';
      errors.push(`${i + 1}번째 사진: ${msg}`);
      // 키·권한·오프라인 오류는 다음 사진도 같은 결과라 멈춘다
      if (e && ['key', 'forbidden', 'offline', 'no_key', 'network'].includes(e.code)) break;
    }
  }
  const aborted = ac.signal.aborted;
  if (session.busy !== job) return; // 화면을 떠나며 취소함 → 결과 버림
  session.busy = null;
  const costText = analyzed ? `이번 분석 비용: ${formatCost(estimateCost(usage, ai.model))}` : '';
  if (aborted && !all.length) {
    setPhotoStatus('');
    ctx.toast('분석을 취소했어요');
    if (ctx.state.tab === 'import') ctx.render();
    return;
  }
  if (!all.length) {
    setPhotoStatus('');
    ctx.toast(errors[0] || '거래를 찾지 못했어요', { type: 'error', duration: 5000 });
    if (ctx.state.tab === 'import') ctx.render();
    return;
  }
  if (aborted) errors.push('남은 사진은 분석을 취소했어요');
  if (ctx.state.tab !== 'import') {
    setReview(ctx, all, [], { source: 'ai', costText, errors });
    ctx.toast('사진 분석이 끝났어요. 불러오기에서 확인하세요', { duration: 3500 });
    return;
  }
  startReview(ctx, all, [], { source: 'ai', costText, errors });
}

// ---------- 검토 화면 ----------

function flagBadges(row) {
  return row.flags.map((f) => h('span', { class: `badge flag flag-${f}` }, FLAG_LABEL[f] || f));
}

function categoryOptions(settings, row) {
  const list = settings.categories
    .filter((c) => c.type === row.type && (!c.hidden || c.id === row.category))
    .sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
  if (!list.some((c) => c.id === row.category)) list.unshift(categoryInfo(settings, row.category));
  return list.map((c) => h('option', { value: c.id, selected: c.id === row.category }, `${c.icon} ${c.name}`));
}

function reviewRow(ctx, row, settings, onChange) {
  const { store } = ctx;
  const id = row.key;
  const cb = h('input', { type: 'checkbox', id: `${id}-cb`, class: 'review-check' });
  const merchant = h('input', {
    id: `${id}-m`, class: 'input review-merchant', type: 'text', maxlength: '100', value: row.merchant,
    placeholder: '가맹점·메모', autocomplete: 'off', enterkeyhint: 'done',
  });
  const date = h('input', { id: `${id}-d`, class: 'input review-date', type: 'date', value: row.date, 'aria-label': '날짜' });
  const amount = h('input', {
    id: `${id}-a`, class: 'input review-amount', type: 'text', inputmode: 'numeric', autocomplete: 'off', enterkeyhint: 'done',
    value: row.amount != null ? groupDigits(String(row.amount)) : '', placeholder: '금액', 'aria-label': '금액(원)',
  });
  const typeSel = h('select', { class: 'input review-select review-type', 'aria-label': '구분' },
    TYPES.map((t) => h('option', { value: t, selected: row.type === t }, TYPE_LABEL[t])));
  const catSel = h('select', { class: 'input review-select review-cat', 'aria-label': '카테고리' });
  const memberSeg = h('div', { class: 'segmented review-members', role: 'radiogroup', 'aria-label': '사용자' });
  const el = h('li', { class: 'review-row' });

  function renderCats() {
    clear(catSel);
    catSel.append(...categoryOptions(settings, row));
  }
  function renderMembers() {
    clear(memberSeg);
    for (const m of MEMBERS) {
      const on = row.member === m;
      memberSeg.append(h('button', {
        type: 'button', role: 'radio', class: `seg-btn${on ? ' active' : ''}`, 'aria-checked': on ? 'true' : 'false',
        style: on ? { background: settings.members[m].color, borderColor: settings.members[m].color } : null,
        onclick: () => { row.member = m; renderMembers(); },
      }, settings.members[m].name));
    }
  }
  function sync() {
    const ok = canCheck(row);
    if (!ok) row.checked = false;
    cb.disabled = !ok;
    cb.checked = row.checked;
    el.classList.toggle('unchecked', !row.checked);
    amount.classList.toggle('input-error', amount.value.trim() !== '' && row.amount == null);
  }

  cb.addEventListener('change', () => { row.checked = cb.checked && canCheck(row); sync(); onChange(); });
  merchant.addEventListener('input', () => { row.merchant = merchant.value; });
  merchant.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); merchant.blur(); } });
  date.addEventListener('change', () => { row.date = date.value; sync(); onChange(); });
  date.addEventListener('input', () => { row.date = date.value; sync(); onChange(); });
  amount.addEventListener('input', () => {
    const r = parseAmountInput(amount.value);
    row.amount = r.ok ? r.value : null;
    sync();
    onChange();
  });
  amount.addEventListener('blur', () => { if (row.amount != null) amount.value = groupDigits(String(row.amount)); });
  amount.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); amount.blur(); } });
  typeSel.addEventListener('change', () => { retypeRow(row, typeSel.value, settings); renderCats(); onChange(); });
  catSel.addEventListener('change', () => { setRowCategory(row, catSel.value, settings); });

  let cancelBox = null;
  if (row.flags.includes('cancel')) {
    cancelBox = h('div', { class: 'review-cancel' });
    const renderCancel = () => {
      clear(cancelBox);
      if (!row.originalDeleted) cancelBox.append(h('p', { class: 'muted small' }, '취소 문자는 저장하지 않아요. 원거래가 있으면 삭제하세요.'));
      if (row.originalDeleted) {
        cancelBox.append(h('p', { class: 'muted small' }, '원거래를 삭제했어요'));
      } else if (row.cancelOriginal) {
        const o = row.cancelOriginal;
        cancelBox.append(h('button', {
          type: 'button', class: 'btn btn-danger btn-small',
          onclick: () => {
            if (!window.confirm(`원거래를 삭제할까요?\n${formatDateHeader(o.date)} · ${o.memo || '메모 없음'} · ${formatNumber(o.amount)}원`)) return;
            const me = store.getDevice().me;
            if (ctx.safely(() => store.deleteTransaction(o.id, monthOf(o.date), { me }))) {
              row.originalDeleted = true;
              row.cancelOriginal = null;
              ctx.toast('원거래를 삭제했어요');
              renderCancel();
            }
          },
        }, `원거래 삭제 (${formatDateHeader(o.date)} ${formatNumber(o.amount)}원)`));
      }
    };
    renderCancel();
  }

  add(el, 
    h('div', { class: 'review-top' },
      h('label', { class: 'review-check-wrap', for: `${id}-cb` }, cb, h('span', { class: 'visually-hidden' }, '저장')),
      h('label', { for: `${id}-m`, class: 'visually-hidden' }, '가맹점·메모'),
      merchant,
    ),
    row.flags.length ? h('div', { class: 'review-flags' }, flagBadges(row)) : null,
    h('div', { class: 'review-line' },
      date,
      h('div', { class: 'review-amount-wrap' }, amount, h('span', { class: 'amount-unit-sm', 'aria-hidden': 'true' }, '원')),
    ),
    h('div', { class: 'review-line' }, typeSel, catSel),
    memberSeg,
    cancelBox,
  );
  renderCats();
  renderMembers();
  sync();
  return { el, sync, renderMembers };
}

function renderReview(ctx, root) {
  const { store } = ctx;
  const settings = store.getSettings();
  const me = store.getDevice().me;
  const rows = session.rows;
  const today = todayLocal();

  const summary = h('p', { class: 'review-summary', 'aria-live': 'polite' });
  const saveBtn = h('button', { type: 'button', class: 'btn btn-primary review-save' });
  const comps = [];

  const refresh = () => {
    const s = selectionSummary(rows);
    const parts = [`${s.total}건 중 ${s.selected}건 선택`, `지출 -${formatNumber(s.expense)}원`, `수입 +${formatNumber(s.income)}원`];
    if (s.saving) parts.push(`저축 ${formatNumber(s.saving)}원`);
    summary.textContent = parts.join(' · ');
    saveBtn.textContent = `${s.selected}건 저장`;
    saveBtn.disabled = s.selected === 0;
  };

  const toggleAll = () => {
    const able = rows.filter(canCheck);
    const all = able.length > 0 && able.every((r) => r.checked);
    for (const r of rows) r.checked = !all && canCheck(r);
    comps.forEach((c) => c.sync());
    refresh();
  };
  const setAllMember = (m) => {
    for (const r of rows) r.member = m;
    comps.forEach((c) => c.renderMembers());
  };

  const onSave = () => {
    const { items, learn } = rowsToSave(rows);
    if (!items.length) { ctx.toast('저장할 거래를 선택해 주세요'); return; }
    let res = null;
    if (!ctx.safely(() => { res = store.saveImported(items, learn, { me }); })) return;
    const top = Object.entries(res.byMonth).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? 1 : -1))[0][0];
    resetSession();
    session.draft = '';
    ctx.toast(`${res.count}건 저장했어요`);
    ctx.state.month = top;
    ctx.setTab('list');
  };

  const onCancel = () => {
    if (rows.length && !window.confirm(`검토 중인 ${rows.length}건이 사라져요. 처음으로 돌아갈까요?`)) return;
    resetSession();
    ctx.render();
  };

  const list = h('ul', { class: 'review-list' });
  for (const r of rows) {
    const c = reviewRow(ctx, r, settings, refresh);
    comps.push(c);
    list.append(c.el);
  }

  add(root, 
    h('header', { class: 'topbar review-topbar' },
      h('button', { type: 'button', class: 'sheet-cancel', onclick: onCancel }, '‹ 처음으로'),
      h('h1', { class: 'page-title review-title' }, '검토 후 저장'),
    ),
    h('div', { class: 'review-head' },
      summary,
      h('div', { class: 'filter-row review-bulk' },
        h('button', { type: 'button', class: 'chip-btn', onclick: toggleAll }, '모두 선택/해제'),
        h('button', { type: 'button', class: 'chip-btn', onclick: () => setAllMember('joint') }, `모두 ${settings.members.joint.name}으로`),
        me ? h('button', { type: 'button', class: 'chip-btn', onclick: () => setAllMember(me) }, `모두 나(${settings.members[me].name})로`) : null,
      ),
    ),
    session.costText ? h('p', { class: 'muted small review-cost' }, session.costText) : null,
    session.errors.length ? h('ul', { class: 'review-errors' }, session.errors.map((e) => h('li', { class: 'field-error' }, e))) : null,
    rows.length
      ? h('p', { class: 'muted small review-tip' }, '라벨이 붙은 행은 기본으로 빠져 있어요. 확인 후 체크하면 함께 저장돼요.')
      : h('div', { class: 'empty' }, h('p', { class: 'empty-title' }, '인식한 거래가 없어요'),
        h('p', { class: 'empty-desc' }, '아래 인식 못 한 줄을 눌러 직접 입력하거나, 처음으로 돌아가 다시 붙여 넣으세요.')),
    list,
    session.unparsed.length ? h('details', { class: 'panel review-unparsed' },
      h('summary', null, `인식 못 한 줄 ${session.unparsed.length}개`),
      h('p', { class: 'muted small' }, '줄을 누르면 그 내용으로 직접 입력 화면이 열려요.'),
      h('ul', null, session.unparsed.map((line) => h('li', null, h('button', {
        type: 'button', class: 'unparsed-line',
        onclick: () => ctx.openEntry({ prefill: guessFromLine(line, today) }),
      }, line)))),
    ) : null,
    rows.length ? h('div', { class: 'review-savebar' }, saveBtn) : null,
  );
  refresh();
}

export function renderImport(ctx, root) {
  if (session.rows) { renderReview(ctx, root); return; }
  add(root, 
    h('header', { class: 'topbar' }, h('h1', { class: 'page-title' }, '불러오기')),
    pastePanel(ctx),
    photoPanel(ctx),
  );
}
