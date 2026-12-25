// SC-5 불러오기 (B-012): 붙여넣기 / 사진으로 올리기(B-030) → 검토 화면 → 일괄 저장.
// 검토 중인 상태는 모듈에 보관해서, 동기화 등으로 화면을 다시 그려도 사라지지 않는다.
import { h, clear, categoryInfo } from './dom.js';
import {
  TYPES, TYPE_LABEL, MEMBERS, todayLocal, nowIso, monthOf, formatNumber, formatDateHeader, parseAmountInput, groupDigits,
} from '../model.js';
import { parsePaste, guessFromLine, tossLabel, MAX_PASTE } from '../import/parser.js';
import {
  buildReviewRows, renameRow, canCheck, retypeRow, pickCategory, selectionSummary, rowsToSave, FLAG_LABEL,
} from '../import/review.js';
import { analyzeImage, estimateCost, formatCost, MODELS, MAX_IMAGES, ClaudeError } from '../import/claude.js';
import { analyzeImageGroq, formatGroqCost, GroqError } from '../import/groq.js';
import { prepareImage, prepareBitmap } from '../import/image.js';
import {
  isSupported as isOcrSupported, isDownloaded as isOcrDownloaded, download as downloadOcr, recognize as ocrRecognize,
  releaseEngine as releaseOcr, OcrError, OCR_ENGINE, OCR_TOTAL_BYTES, OCR_TOTAL_MB,
} from '../import/ocr-local.js';
import { pickMethod } from '../import/method.js';
import { originalNote } from './rename.js';
import { finishSave, splitLearn } from './remember.js';
import { screenFromBoxes, screenFromCandidates, stitchPhotos, flagOverlaps } from '../import/stitch.js';
import { readVideo, isVideo, VideoError } from '../import/video.js';

/** 네이티브 append 는 null 을 "null" 글자로 넣으므로 걸러서 붙인다 */
const add = (el, ...kids) => el.append(...kids.flat().filter((k) => k != null && k !== false));

const session = {
  draft: '',
  rows: null, // 검토 행[] (null = 입력 화면)
  confirmedNew: false, // 카메라 열기 전 '검토 중 n건 사라짐' 확인을 이미 받음
  unparsed: [],
  source: 'paste',
  costText: '',
  methodText: '', // 결과 화면 상단 '어떤 방식으로 인식했는지'
  notice: '', // 이어 붙인 캡쳐 안내(오류가 아님)
  errors: [],
  busy: null, // { done, total, ac, text, percent, what('사진'|'영상'|'사진과 영상') }
  failed: null, // { message, files, action: 'local'|'retry', settings } — 실패 시 [기기 안에서 인식]/[다시 시도] 버튼용(사진은 메모리에만)
  leftover: null, // { files, numbers, label } — 검토 화면에서 못 읽은/남은 사진을 기기 안에서 이어 읽기(사진은 메모리에만)
  appendSeq: 0, // 이어 읽은 행의 key 접두사(행 id 중복 방지)
  previewUrl: null, // 자동 인식 불가 시 찍은 사진: objectURL — 메모리에서만 쓰고 저장·동기화하지 않음
  previewReason: '',
};

/** 찍은 사진 미리보기 해제 (objectURL revoke) */
function clearPreview() {
  if (session.previewUrl) {
    try { URL.revokeObjectURL(session.previewUrl); } catch (_) { /* 무시 */ }
  }
  session.previewUrl = null;
  session.previewReason = '';
}

function resetSession() {
  clearPreview();
  session.rows = null;
  session.unparsed = [];
  session.costText = '';
  session.methodText = '';
  session.notice = '';
  session.errors = [];
  session.failed = null;
  session.leftover = null;
}

export function hasPendingReview() {
  return !!(session.rows && session.rows.length) || !!session.busy;
}

/** 불러오기 화면을 떠나도 되는지 (검토 중이면 확인). true 면 떠남 */
export function confirmLeaveImport() {
  if (session.busy) {
    if (!window.confirm(`${session.busy.what}을 읽는 중이에요. 취소하고 나갈까요?`)) return false;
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
  session.methodText = extra.methodText || '';
  session.notice = extra.notice || '';
  session.errors = extra.errors || [];
}

function startReview(ctx, candidates, unparsed, extra = {}) {
  setReview(ctx, candidates, unparsed, extra);
  window.scrollTo(0, 0);
  ctx.render();
}

const isOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false;

/** 셀룰러 연결로 확인되면 true (navigator.connection 은 Safari 에 없음 → false) */
function onCellular() {
  const c = typeof navigator !== 'undefined' ? navigator.connection : null;
  return !!(c && (c.type === 'cellular' || c.saveData === true));
}

// ---------- 인식 방식 결정 (B-036) ----------

const METHOD_TEXT = {
  groq: 'Groq 무료 AI로 인식',
  claude: 'Claude AI로 인식',
  local: '기기 안에서 인식(사진이 밖으로 나가지 않았어요)',
  video: '영상은 기기 안에서 인식(밖으로 나가지 않았어요)',
};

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
    id: 'paste-text', class: 'input paste-area', rows: '6', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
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

  // 최후 폴백: 이 브라우저에서 자동 인식을 못 할 때만 찍은 사진을 보여 주고 라이브 텍스트 복사를 안내
  const preview = session.previewUrl ? h('div', { class: 'camera-preview' },
    h('p', { class: 'field-error' }, session.previewReason || '이 기기에서는 자동 인식을 할 수 없어요'),
    h('img', { src: session.previewUrl, alt: '찍은 사진', class: 'camera-img' }),
    h('ol', { class: 'help-list camera-steps' },
      h('li', null, '사진 속 글자를 ', h('strong', null, '길게 눌러'), ' 선택하고(라이브 텍스트) ', h('strong', null, '모두 선택 → 복사'), '하세요.'),
      h('li', null, '바로 아래 칸에 붙여 넣고 ', h('strong', null, '분석하기'), '를 누르세요.'),
    ),
    h('p', { class: 'muted small' }, '사진은 이 화면에서만 보이고 저장·전송되지 않아요.'),
    h('button', { type: 'button', class: 'btn btn-block', onclick: () => { clearPreview(); ctx.render(); } }, '사진 닫기'),
  ) : null;

  return h('section', { class: 'panel', id: 'paste-panel' },
    h('h2', { class: 'panel-title' }, '글자 붙여넣기'),
    preview,
    h('p', { class: 'muted small' }, '카드 승인 문자처럼 이미 복사한 글자가 있으면 붙여 넣으세요. 여러 건이 섞여 있어도 돼요.'),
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

/** 지금 설정으로 사진을 올리면 어떻게 읽는지 한 줄 안내 */
function methodHint(ctx) {
  const ai = ctx.store.getAi();
  const online = isOnline();
  const m = pickMethod(ai, { online, localSupported: localSupported(), localDownloaded: !!ai.local.downloadedAt });
  if (m === 'groq') return 'Groq 무료 AI 가 읽어요. 계좌·카드번호는 가린 뒤 올리세요.';
  if (m === 'claude') return `Claude(${(MODELS[ai.model] || {}).label || ai.model})가 읽어요. 사진 1장 약 2원이 키 주인에게 청구돼요.`;
  if (m === 'local') {
    return ai.local.downloadedAt
      ? '기기 안에서 읽어요. 사진이 밖으로 나가지 않아요.'
      : `기기 안에서 읽어요(사진이 밖으로 나가지 않아요). 처음 한 번 인식 데이터 약 ${OCR_TOTAL_MB}MB 를 받아요.`;
  }
  return online ? '이 브라우저는 자동 인식을 지원하지 않아요. 찍은 사진의 글자를 복사해 붙여 넣으세요.' : '오프라인에서는 붙여넣기를 이용하세요';
}

/** 영상 안내 한 줄. AI 로 읽는 설정이면 영상은 보내지 않는다는 것과 처음 받을 양도 알린다 */
function videoHint(ctx) {
  const ai = ctx.store.getAi();
  const m = pickMethod(ai, { online: isOnline(), localSupported: localSupported(), localDownloaded: !!ai.local.downloadedAt });
  const base = '내역이 많으면 화면 녹화로 천천히 훑은 영상을 고르세요. 한 번에 이어 붙여 드려요.';
  if ((m !== 'groq' && m !== 'claude') || !localSupported()) return base;
  return `${base} 영상은 기기 안에서만 읽어요${ai.local.downloadedAt ? '' : `(처음 한 번 약 ${OCR_TOTAL_MB}MB 를 받아요)`}.`;
}

function photoPanel(ctx) {
  const status = h('p', { class: 'sync-result', 'aria-live': 'polite', 'data-photo-status': '' });
  const camera = h('button', {
    type: 'button', class: 'btn btn-primary btn-block btn-camera', disabled: !!session.busy, 'data-photo-pick': '',
    onclick: () => openCamera(ctx, { capture: true }),
  }, '📷 카메라로 찍기');
  const pick = h('button', {
    type: 'button', class: 'btn btn-block', disabled: !!session.busy, 'data-photo-pick': '',
    onclick: () => openCamera(ctx, { capture: false }),
  }, `사진·영상 고르기 (최대 ${MAX_IMAGES}개)`);
  const cancel = h('button', {
    type: 'button', class: 'btn btn-block', hidden: !session.busy, 'data-photo-cancel': '',
    onclick: () => { if (session.busy) session.busy.ac.abort(); },
  }, '취소');
  const progress = h('progress', { class: 'photo-progress', max: '100', hidden: !session.busy, 'data-photo-progress': '' });
  const failed = session.failed;
  const methodEl = h('p', { class: 'muted small photo-method' }, methodHint(ctx));
  const videoEl = h('p', { class: 'muted small', 'data-video-hint': '' }, videoHint(ctx));
  const panel = h('section', { class: 'panel', id: 'photo-panel', 'data-photo-panel': '' },
    h('h2', { class: 'panel-title' }, '사진으로 자동 입력'),
    h('p', { class: 'muted small', 'data-photo-hint': '' }, '영수증·토스 거래내역·카드 문자 캡쳐를 찍거나 고르면 바로 읽어서 목록으로 보여 드려요.'),
    h('div', { class: 'btn-col' }, camera, pick),
    videoEl,
    progress,
    status,
    cancel,
    failed ? h('div', { class: 'photo-failed' },
      h('p', { class: 'field-error' }, failed.message),
      failed.files && failed.files.length > 0 && localSupported() ? h('button', {
        type: 'button', class: 'btn btn-primary btn-block', 'data-photo-fallback': '',
        onclick: () => { const files = failed.files; session.failed = null; runPhotos(ctx, files, failed.method || 'local'); },
      }, failed.action === 'retry' ? '다시 시도' : '기기 안에서 인식') : null,
      failed.settings ? h('button', { type: 'button', class: 'btn btn-block', onclick: () => ctx.openAiSettings() }, '설정 열기') : null,
    ) : null,
    methodEl,
  );
  if (session.busy) renderBusy(status, progress, cancel);
  checkLocalCache(ctx, methodEl, videoEl);
  return panel;
}

/**
 * 캐시가 지워졌는데 downloadedAt 이 남아 있으면 기록을 지우고 안내를 고친다(Sprint 3.5 리뷰 🟢-2).
 * 설정 화면을 열지 않아도 불러오기 화면에서 바로 맞춰진다.
 */
let cacheCheck = null;
function checkLocalCache(ctx, methodEl, videoEl) {
  if (cacheCheck || session.busy || !ctx.store.getAi().local.downloadedAt) return;
  cacheCheck = isOcrDownloaded().then((has) => {
    if (!has && !session.busy && ctx.store.getAi().local.downloadedAt) {
      ctx.safely(() => ctx.store.setAi({ local: { engine: null, downloadedAt: null, bytes: 0 } }));
      if (methodEl.isConnected) { methodEl.textContent = methodHint(ctx); videoEl.textContent = videoHint(ctx); }
    }
  }).catch(() => {}).finally(() => { cacheCheck = null; });
}

function renderBusy(status, progress, cancel) {
  const b = session.busy;
  if (!b) {
    status.textContent = '';
    progress.hidden = true;
    cancel.hidden = true;
    return;
  }
  status.textContent = b.text || '';
  status.className = 'sync-result';
  cancel.hidden = false;
  if (b.percent != null) {
    progress.hidden = false;
    progress.value = b.percent;
  } else {
    progress.hidden = true;
  }
}

/** 진행 상태 갱신(화면 전체를 다시 그리지 않음) */
function setBusy(patch) {
  if (session.busy) Object.assign(session.busy, patch);
  const status = document.querySelector('[data-photo-status]');
  const progress = document.querySelector('[data-photo-progress]');
  const cancel = document.querySelector('[data-photo-cancel]');
  if (status && progress && cancel) renderBusy(status, progress, cancel);
  for (const b of document.querySelectorAll('[data-photo-pick]')) b.disabled = !!session.busy;
}

let localSupportCache = null;
function localSupported() {
  if (localSupportCache == null) localSupportCache = isOcrSupported();
  return localSupportCache;
}

// 파일 입력은 body 에 하나씩 두고 재사용한다 → 입력 시트(＋)에서 눌러 시트가 닫혀도 결과를 받을 수 있다
const pickers = {};
let pickerCtx = null;
function picker(capture) {
  const k = capture ? 'camera' : 'album';
  if (pickers[k]) return pickers[k];
  const el = document.createElement('input');
  el.type = 'file';
  el.accept = capture ? 'image/*' : 'image/*,video/*';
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
  if (session.busy) { ctx.toast(`${session.busy.what}을 읽는 중이에요. 끝난 뒤 다시 시도하세요`); return; }
  // 찍기 전에 확인(confirm 은 동기라 click 은 여전히 같은 탭 처리 안) — Sprint 3 리뷰 🟢-2
  if (session.rows && session.rows.length) {
    if (!window.confirm(`검토 중인 ${session.rows.length}건이 사라져요. 새로 시작할까요?`)) return;
    session.confirmedNew = true;
  }
  pickerCtx = ctx;
  picker(capture).click();
}

/**
 * 찍은/고른 사진 처리: 버튼 없이 바로 인식을 시작한다(진행 표시만) → 끝나면 검토 화면.
 * 자동 인식을 쓸 수 없을 때(미지원 브라우저, 오프라인 + 기기 안 데이터 없음)만 라이브 텍스트 안내로 넘어간다.
 */
function handlePhotos(ctx, files) {
  // 어느 탭에서 왔든 입력 시트는 닫는다(불러오기 탭에서 ＋ → 카메라, Sprint 3 리뷰 🟡-2)
  if (ctx.closeEntry) ctx.closeEntry();
  const confirmed = session.confirmedNew;
  session.confirmedNew = false;
  if (!confirmed && session.rows && session.rows.length) {
    if (!window.confirm(`검토 중인 ${session.rows.length}건이 사라져요. 새로 시작할까요?`)) return;
  }
  if (session.rows) resetSession();
  session.failed = null;
  if (ctx.state.tab !== 'import') ctx.goImport();
  if (ctx.state.tab !== 'import') return;
  const imgs = files.filter((f) => !f.type || f.type.startsWith('image/') || isVideo(f));
  if (!imgs.length) { ctx.toast('사진이나 영상 파일만 올릴 수 있어요'); return; }
  const ai = ctx.store.getAi();
  const method = pickMethod(ai, { online: isOnline(), localSupported: localSupported(), localDownloaded: !!ai.local.downloadedAt });
  if (method === 'livetext') {
    const photo = imgs.find((f) => !isVideo(f));
    if (!photo) { ctx.toast(isOnline() ? '이 브라우저에서는 영상을 읽을 수 없어요. 캡쳐나 붙여넣기를 이용하세요' : '오프라인에서는 붙여넣기를 이용하세요', { type: 'error', duration: 5000 }); return; }
    showLiveTextFallback(ctx, photo, isOnline() ? '이 브라우저는 자동 인식을 지원하지 않아요. 글자를 복사해 붙여 넣으세요' : '오프라인에서는 붙여넣기를 이용하세요');
    return;
  }
  runPhotos(ctx, imgs, method);
}

function showLiveTextFallback(ctx, img, reason) {
  clearPreview();
  session.previewUrl = URL.createObjectURL(img);
  session.previewReason = reason;
  ctx.render();
  const el = document.getElementById('paste-panel');
  if (el) el.scrollIntoView({ block: 'start' });
}

/** 기기 안 인식 데이터가 없으면 받는다(셀룰러면 1회 확인). true = 준비됨 */
async function ensureLocalData(ctx, job) {
  if (await isOcrDownloaded()) {
    const ai = ctx.store.getAi();
    if (!ai.local.downloadedAt) ctx.safely(() => ctx.store.setAi({ local: { engine: OCR_ENGINE, downloadedAt: nowIso(), bytes: OCR_TOTAL_BYTES } }));
    return true;
  }
  // 캐시가 비었는데 받은 기록이 남아 있으면 지운다(🟢-2)
  if (ctx.store.getAi().local.downloadedAt) ctx.safely(() => ctx.store.setAi({ local: { engine: null, downloadedAt: null, bytes: 0 } }));
  if (!isOnline()) throw new OcrError('offline', '오프라인에서는 붙여넣기를 이용하세요');
  if (onCellular() && !window.confirm(`처음 한 번 기기 안 인식 데이터 약 ${OCR_TOTAL_MB}MB 를 받아요(이후엔 바로 돼요).\n지금 셀룰러 데이터로 연결돼 있어요. 받을까요?`)) {
    throw new OcrError('declined', '받기를 취소했어요. Wi-Fi 에서 다시 시도하거나 붙여넣기를 이용하세요');
  }
  setBusy({ text: `처음 한 번 인식 데이터 받는 중… 0% (약 ${OCR_TOTAL_MB}MB)`, percent: 0 });
  await downloadOcr({
    signal: job.ac.signal,
    onProgress: (got, total) => {
      const p = Math.min(100, Math.floor((got / total) * 100));
      if (p !== job.percent) setBusy({ text: `처음 한 번 인식 데이터 받는 중… ${p}% (약 ${OCR_TOTAL_MB}MB)`, percent: p });
    },
  });
  ctx.safely(() => ctx.store.setAi({ local: { engine: OCR_ENGINE, downloadedAt: nowIso(), bytes: OCR_TOTAL_BYTES } }));
  return true;
}

/** 사진 1장 → 화면 { rows, loose, unparsed, candidates } + usage (방식별) */
async function recognizeOne(ctx, file, method, env) {
  const { ai, settings, names, today, signal } = env;
  if (method === 'local') {
    const bmp = await prepareBitmap(file);
    const { width } = bmp; // 넘기고 나면 0 이 된다
    const boxes = await ocrRecognize(bmp, { signal });
    return { ...screenFromBoxes(boxes, { today, memberNames: names, width }), usage: null };
  }
  const img = await prepareImage(file);
  if (signal.aborted) throw new OcrError('aborted', '');
  const common = { imageBase64: img.base64, mediaType: img.mediaType, today, settings, memberNames: names, signal, isOnline };
  const r = method === 'groq'
    ? await analyzeImageGroq({ ...common, apiKey: ai.groq.apiKey, model: ai.groq.model })
    : await analyzeImage({ ...common, apiKey: ai.apiKey, model: ai.model });
  for (const c of r.candidates) if (c.kind === 'toss') tossLabel(c, names);
  return { ...screenFromCandidates(r.candidates), usage: r.usage };
}

/** 영상 1개 → 이어 붙인 후보. 인식 방식 설정과 관계없이 항상 기기 안에서만 읽는다 */
async function recognizeVideo(ctx, file, env, job, head) {
  if (!localSupported()) throw new OcrError('unsupported_video', '이 브라우저에서는 영상을 읽을 수 없어요. 캡쳐를 이용하세요');
  job.preparing = true;
  await ensureLocalData(ctx, job);
  job.preparing = false;
  return readVideo(file, {
    today: env.today, memberNames: env.names, signal: env.signal, list: `v${job.done}-`,
    onProgress: (p) => setBusy(p.phase === 'scan'
      ? { text: `${head}영상을 훑는 중… ${Math.round(p.ratio * 100)}%`, percent: p.ratio * 20 }
      : { text: `${head}기기 안에서 읽는 중… ${Math.min(p.done + 1, p.total)}/${p.total}화면 · ${p.found}건 찾음`, percent: 20 + (p.done / p.total) * 80 }),
  });
}

const STOP_CODES = ['key', 'forbidden', 'offline', 'no_key', 'network', 'rate', 'model_gone', 'unsupported', 'download', 'storage', 'declined'];

/**
 * 사진들을 차례로 읽는다.
 * opts.append: 검토 화면의 지금 행 뒤에 이어 붙인다(🟡-2 남은 사진 기기 안 인식). opts.numbers: 원래 사진 번호(오류 문구용)
 */
async function runPhotos(ctx, files, method, opts = {}) {
  if (session.busy) return;
  const append = !!(opts.append && session.rows);
  let list = files;
  let numbers = Array.isArray(opts.numbers) && opts.numbers.length === files.length ? opts.numbers : null;
  if (list.length > MAX_IMAGES) {
    ctx.toast(`한 번에 ${MAX_IMAGES}장까지예요. 앞의 ${MAX_IMAGES}장만 읽어요`, { duration: 3500 });
    list = list.slice(0, MAX_IMAGES);
    if (numbers) numbers = numbers.slice(0, MAX_IMAGES);
  }
  const numOf = (i) => (numbers ? numbers[i] : i + 1);
  clearPreview();
  session.failed = null;
  if (append) session.leftover = null;
  const ai = ctx.store.getAi();
  const settings = ctx.store.getSettings();
  const env = { ai, settings, names: memberNames(settings), today: todayLocal(), signal: null };
  const ac = new AbortController();
  env.signal = ac.signal;
  const movies = list.filter(isVideo).length;
  const what = !movies ? '사진' : movies === list.length ? '영상' : '사진과 영상';
  const job = { done: 0, total: list.length, ac, text: '', percent: null, what };
  session.busy = job;
  if (ctx.state.tab === 'import') ctx.render();
  const label = method === 'local' ? '기기 안에서 읽는 중' : 'AI 가 읽는 중';
  const photos = []; // 사진마다 읽은 화면. 겹치는 캡쳐는 모두 읽은 뒤 한 번에 이어 붙인다
  const videos = []; // 영상마다 이어 붙인 후보
  const errors = [];
  const leftover = []; // AI 로 못 읽은 사진(오류·0건) + 멈춘 뒤 남은 사진 → 기기 안에서 이어 읽기 후보
  const leftNums = [];
  const usage = { input: 0, output: 0 };
  let analyzed = 0;
  let stopErr = null;
  let prepFailed = false; // 기기 안 인식 데이터 받기(준비) 단계 실패
  try {
    if (method === 'local') { job.preparing = true; await ensureLocalData(ctx, job); job.preparing = false; }
    for (let i = 0; i < list.length; i += 1) {
      if (ac.signal.aborted) break;
      job.done = i;
      const video = isVideo(list[i]);
      setBusy({ text: video ? '영상을 여는 중…' : list.length > 1 ? `${label}… ${i + 1}/${list.length}` : `${label}…`, percent: null });
      try {
        if (video) {
          const r = await recognizeVideo(ctx, list[i], env, job, list.length > 1 ? `${numOf(i)}번째 ` : '');
          analyzed += 1;
          videos.push(r);
          errors.push(...r.notes);
          continue;
        }
        const r = await recognizeOne(ctx, list[i], method, env);
        analyzed += 1;
        if (r.usage) { usage.input += r.usage.input; usage.output += r.usage.output; }
        photos.push(r);
        if (!r.candidates.length) {
          errors.push(`${numOf(i)}번째 사진: 거래를 찾지 못했어요`);
          leftover.push(list[i]);
          leftNums.push(numOf(i));
        }
      } catch (e) {
        if (ac.signal.aborted || (e && e.code === 'aborted')) break;
        if (job.preparing) throw e;
        const known = e && (e instanceof VideoError || e instanceof ClaudeError || e instanceof GroqError || e instanceof OcrError || e.name === 'ImageError');
        const text = known ? e.message : '알 수 없는 오류가 났어요';
        errors.push(video ? (list.length > 1 ? `${numOf(i)}번째 영상: ${text}` : text) : `${numOf(i)}번째 사진: ${text}`);
        if (video) continue; // 다시 해도 같은 결과이고, 사진의 성패와는 무관하다
        leftover.push(list[i]);
        leftNums.push(numOf(i));
        // 키·권한·한도·연결 오류는 다음 사진도 같은 결과라 멈춘다 → 남은 사진도 이어 읽기 후보
        if (e && STOP_CODES.includes(e.code)) {
          stopErr = e;
          for (let j = i + 1; j < list.length; j += 1) { leftover.push(list[j]); leftNums.push(numOf(j)); }
          break;
        }
      }
    }
  } catch (e) {
    // 기기 안 인식 데이터 받기 실패·취소
    if (!(ac.signal.aborted || (e && e.code === 'aborted'))) {
      stopErr = e instanceof OcrError ? e : new OcrError('failed', '기기 안 인식을 준비하지 못했어요');
      prepFailed = true;
    }
    // 사진은 AI 로 읽었고 영상용 데이터만 못 받았다 → 검토 화면에서 이어 읽을 수 있게 남긴다
    if (prepFailed && method !== 'local') {
      errors.push(stopErr.message);
      for (let j = job.done; j < list.length; j += 1) { leftover.push(list[j]); leftNums.push(numOf(j)); }
    }
  } finally {
    if (method === 'local' || list.some(isVideo)) releaseOcr(); // 아이폰 메모리 반환(다음 사진 때 다시 시작)
  }
  const aborted = ac.signal.aborted;
  if (session.busy !== job) return; // 화면을 떠나며 취소함 → 결과 버림
  session.busy = null;
  const joined = stitchPhotos(photos);
  // 겹친 줄이 조용히 사라진 것처럼 보이지 않게 알린다
  const notice = joined.joined ? `겹친 캡쳐 ${joined.joined}장을 이어 붙였어요. 두 번 나온 ${joined.merged}줄은 한 번만 넣었어요` : '';
  const all = [...flagOverlaps([joined.candidates, ...videos.map((v) => v.candidates)])].flat();
  const unparsed = [...joined.unparsed, ...videos.flatMap((v) => v.unparsed)];
  const backToInput = () => { setBusy({}); if (ctx.state.tab === 'import') ctx.render(); };

  if (append) { finishAppend(ctx, { all, unparsed, errors, aborted, stopErr, prepFailed, list, numbers, method, what, notice }); return; }

  let costText = '';
  if (photos.length && method === 'groq') costText = formatGroqCost(usage);
  else if (photos.length && method === 'claude') costText = `이번 분석 비용: ${formatCost(estimateCost(usage, ai.model))}`;
  if (aborted && !all.length) {
    ctx.toast('취소했어요');
    backToInput();
    return;
  }
  if (!all.length && !unparsed.length) {
    const msg = stopErr ? stopErr.message : (errors[0] || '거래를 찾지 못했어요');
    // AI 경로는 오류 종류·0건과 상관없이 [기기 안에서 인식] 1탭(🟡-1). 자동으로 넘어가지는 않는다(사진이 어디로 갈지 사용자가 고름)
    // 기기 안 데이터 받기 실패는 [다시 시도] 1탭(🟡-3) — 같은 사진으로 이어 받고 바로 인식
    const stills = list.filter((f) => !isVideo(f)); // 영상은 이미 기기 안에서 읽어 봤다
    const aiFail = method !== 'local' && !prepFailed && stills.length > 0;
    const retry = prepFailed && !(stopErr && stopErr.code === 'unsupported');
    session.failed = {
      message: msg,
      files: retry ? list : aiFail ? stills : null,
      action: retry ? 'retry' : 'local',
      method: retry ? method : 'local',
      settings: !!(stopErr && ['key', 'forbidden', 'model_gone', 'no_key'].includes(stopErr.code)),
    };
    const hasButton = (aiFail || retry) && localSupported();
    if (!hasButton) ctx.toast(msg, { type: 'error', duration: 5000 });
    backToInput();
    return;
  }
  if (aborted) errors.push(list.some(isVideo) ? '취소해서 읽은 데까지만 보여 드려요' : '남은 사진은 취소했어요');
  else if (stopErr && !prepFailed && list.length > analyzed + 1) errors.push('남은 사진은 읽지 않았어요');
  const how = [photos.length || !videos.length ? METHOD_TEXT[method] : null, videos.length && !(photos.length && method === 'local') ? METHOD_TEXT.video : null].filter(Boolean).join(' · ');
  const extra = { source: method === 'local' ? 'ocr' : 'ai', costText, errors, methodText: how, notice };
  setReview(ctx, all, unparsed, extra);
  // 🟡-2: AI 로 못 읽은/남은 사진은 검토 화면에서 1탭으로 기기 안에서 이어 읽는다
  if (method !== 'local' && !aborted && leftover.length && localSupported()) {
    session.leftover = {
      files: leftover,
      numbers: leftNums,
      label: stopErr ? `남은 ${leftover.length}장 기기 안에서 인식` : `못 읽은 ${leftover.length}장 기기 안에서 인식`,
    };
  }
  if (ctx.state.tab !== 'import') {
    ctx.toast(`${what}을 다 읽었어요. 불러오기에서 확인하세요`, { duration: 3500 });
    return;
  }
  window.scrollTo(0, 0);
  ctx.render();
}

/** 이어 읽은 결과를 지금 검토 행 뒤에 붙인다(사용자가 고친 기존 행은 그대로) */
function finishAppend(ctx, { all, unparsed, errors, aborted, stopErr, prepFailed, list, numbers, method, what, notice }) {
  const rerender = () => { if (ctx.state.tab === 'import') ctx.render(); };
  if (!session.rows) return; // 그사이 저장·처음으로
  if (aborted && !all.length && !unparsed.length) {
    // 취소: 다시 누를 수 있게 버튼을 되살린다
    session.leftover = { files: list, numbers: numbers || list.map((_, i) => i + 1), label: `남은 ${list.length}장 기기 안에서 인식` };
    ctx.toast('취소했어요');
    rerender();
    return;
  }
  const { store } = ctx;
  const settings = store.getSettings();
  const me = store.getDevice().me || 'joint';
  session.appendSeq += 1;
  const added = buildReviewRows(all, { settings, existing: store.getAllTransactions(), me });
  for (const r of added) r.key = `a${session.appendSeq}${r.key}`;
  session.rows = session.rows.concat(added);
  session.unparsed = session.unparsed.concat(unparsed);
  // 앞서 AI 가 못 읽은 사진에 대한 오류 문구는 이번 결과로 바꾼다
  const n = all.length;
  const notes = [];
  if (prepFailed && stopErr) {
    notes.push(stopErr.message);
    if (localSupported() && stopErr.code !== 'unsupported') {
      session.leftover = { files: list, numbers: numbers || list.map((_, i) => i + 1), label: `남은 ${list.length}장 다시 시도` };
    }
  } else {
    if (!n && !errors.length) notes.push('기기 안에서도 거래를 찾지 못했어요'); // 찾았으면 상단 '어떤 방식으로 인식' 줄로 충분(빨간 오류로 보이지 않게)
  }
  if (aborted) notes.push('남은 사진은 취소했어요');
  session.errors = [...notes, ...errors];
  if (notice) session.notice = notice;
  const LOCAL_NOTE = '남은 사진은 기기 안에서 인식';
  if (!prepFailed && !session.methodText.includes(LOCAL_NOTE)) {
    session.methodText = session.methodText ? `${session.methodText} · ${LOCAL_NOTE}` : METHOD_TEXT[method];
  }
  if (ctx.state.tab !== 'import') {
    ctx.toast(`${what}을 다 읽었어요. 불러오기에서 확인하세요`, { duration: 3500 });
    return;
  }
  rerender();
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

function reviewRow(ctx, row, settings, onChange, onRename, onCategory) {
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
    value: row.amount != null ? groupDigits(String(row.amount)) : '', placeholder: row.flags.includes('foreign') ? '원화 금액' : '금액', 'aria-label': '금액(원)',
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

  // 외화 행은 원화 금액만 비어 있다 → 넣으면 바로 선택된다(직접 체크를 만지면 그대로 둔다)
  let fillToCheck = row.amount == null && row.flags.every((f) => f === 'foreign');
  cb.addEventListener('change', () => { fillToCheck = false; row.checked = cb.checked && canCheck(row); sync(); onChange(); });
  merchant.addEventListener('input', () => { row.merchant = merchant.value; });
  merchant.addEventListener('change', () => onRename(row));
  merchant.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); merchant.blur(); } });
  date.addEventListener('change', () => { row.date = date.value; sync(); onChange(); });
  date.addEventListener('input', () => { row.date = date.value; sync(); onChange(); });
  amount.addEventListener('input', () => {
    const r = parseAmountInput(amount.value);
    row.amount = r.ok ? r.value : null;
    if (fillToCheck) row.checked = canCheck(row);
    sync();
    onChange();
  });
  amount.addEventListener('blur', () => { if (row.amount != null) amount.value = groupDigits(String(row.amount)); });
  amount.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); amount.blur(); } });
  typeSel.addEventListener('change', () => { retypeRow(row, typeSel.value, settings); renderCats(); onChange(); });
  catSel.addEventListener('change', () => onCategory(row, catSel.value));

  let cancelBox = null;
  if (row.flags.includes('cancel')) {
    cancelBox = h('div', { class: 'review-cancel' });
    const renderCancel = () => {
      clear(cancelBox);
      if (!row.originalDeleted) {
        cancelBox.append(h('p', { class: 'muted small' }, row.kind === 'card_list'
          ? `취소된 결제라 저장하지 않아요.${row.cancelOriginal ? ' 전에 저장한 내역이면 삭제하세요.' : ''}`
          : '취소 문자는 저장하지 않아요. 원거래가 있으면 삭제하세요.'));
      }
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
    originalNote(merchant, row.original),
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
  const renderName = () => {
    if (merchant.value !== row.merchant) {
      merchant.value = row.merchant;
      merchant.dispatchEvent(new Event('input')); // 원래 이름 줄 갱신
    }
    renderCats();
  };
  return { el, row, sync, renderMembers, renderName, renderCats };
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
    if (session.busy) { ctx.toast('남은 사진을 읽는 중이에요. 끝난 뒤 저장하세요'); return; }
    if (document.activeElement) document.activeElement.blur(); // 아이폰은 버튼을 눌러도 입력 칸의 change 가 안 올 수 있다 → 고친 이름을 확정
    const { items, learn, renames, cats } = rowsToSave(rows);
    if (!items.length) { ctx.toast('저장할 거래를 선택해 주세요'); return; }
    const follow = store.getFollowCategory();
    const [learnNow, learnLater] = splitLearn(follow ? learn : [], renames);
    let res = null;
    if (!ctx.safely(() => { res = store.saveImported(items, learnNow, { me }); })) return;
    const top = Object.entries(res.byMonth).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? 1 : -1))[0][0];
    resetSession();
    session.draft = '';
    ctx.state.month = top;
    ctx.setTab('list');
    finishSave(ctx, { saved: `${res.count}건 저장했어요`, renames, cats: follow ? cats : [], learn: learnLater, me, skip: res.ids });
  };

  saveBtn.addEventListener('click', onSave); // Sprint 3 에서 연결이 빠져 있던 버그 수정(Sprint 3.5)

  const onCancel = () => {
    if (rows.length && !window.confirm(`검토 중인 ${rows.length}건이 사라져요. 처음으로 돌아갈까요?`)) return;
    if (session.busy) { session.busy.ac.abort(); session.busy = null; }
    resetSession();
    ctx.render();
  };

  const onRename = (row) => {
    const changed = new Set(renameRow(rows, row, settings));
    for (const c of comps) if (changed.has(c.row)) c.renderName();
  };

  const onCategory = (row, id) => {
    const same = new Set(pickCategory(rows, row, id, settings, store.getFollowCategory()));
    if (!same.size) return;
    for (const c of comps) if (same.has(c.row)) c.renderCats();
    ctx.toast(`이름이 같은 ${same.size}건도 바꿨어요`);
  };

  const list = h('ul', { class: 'review-list' });
  for (const r of rows) {
    const c = reviewRow(ctx, r, settings, refresh, onRename, onCategory);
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
    session.methodText ? h('p', { class: 'review-method' }, session.methodText) : null,
    session.notice ? h('p', { class: 'review-method', 'data-joined': '' }, session.notice) : null,
    session.costText ? h('p', { class: 'muted small review-cost' }, session.costText) : null,
    session.errors.length ? h('ul', { class: 'review-errors' }, session.errors.map((e) => h('li', { class: 'field-error' }, e))) : null,
    leftoverBox(ctx),
    rows.length
      ? h('p', { class: 'muted small review-tip' }, rows.some((r) => r.flags.length || !canCheck(r))
        ? `확인이 필요한 ${rows.filter((r) => r.flags.length || !canCheck(r)).length}건(표시가 붙은 행)은 빠져 있어요. 나머지는 바로 저장하면 돼요.`
        : '추천 카테고리로 채웠어요. 맞으면 바로 저장하세요.')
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

/** 검토 화면: 못 읽은/남은 사진을 기기 안에서 이어 읽는 버튼 + 진행 표시(🟡-2) */
function leftoverBox(ctx) {
  const left = session.leftover;
  if (!left && !session.busy) return null;
  const status = h('p', { class: 'sync-result', 'aria-live': 'polite', 'data-photo-status': '' });
  const progress = h('progress', { class: 'photo-progress', max: '100', hidden: true, 'data-photo-progress': '' });
  const cancel = h('button', {
    type: 'button', class: 'btn btn-block', hidden: true, 'data-photo-cancel': '',
    onclick: () => { if (session.busy) session.busy.ac.abort(); },
  }, '취소');
  const btn = left && !session.busy ? h('button', {
    type: 'button', class: 'btn btn-primary btn-block', 'data-photo-pick': '', 'data-photo-leftover': '',
    onclick: () => {
      const cur = session.leftover;
      if (!cur || session.busy) return;
      runPhotos(ctx, cur.files, 'local', { append: true, numbers: cur.numbers });
    },
  }, left.label) : null;
  const box = h('div', { class: 'photo-failed review-leftover' },
    btn,
    btn ? h('p', { class: 'muted small' }, '사진이 밖으로 나가지 않아요. 찾은 거래는 아래 목록에 이어 붙여요.') : null,
    progress,
    status,
    cancel,
  );
  if (session.busy) renderBusy(status, progress, cancel);
  return box;
}

export function renderImport(ctx, root) {
  if (session.rows) { renderReview(ctx, root); return; }
  add(root, 
    h('header', { class: 'topbar' }, h('h1', { class: 'page-title' }, '불러오기')),
    photoPanel(ctx),
    pastePanel(ctx),
  );
}
