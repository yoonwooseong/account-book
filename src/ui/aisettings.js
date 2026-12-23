// 설정 > 사진 자동 인식 (B-030 Claude, B-034 Groq, B-035 기기 안, B-036 방식 선택).
// 키는 device.ai 에만 저장(기기 전용 비밀값 — 백업·동기화·로그 제외). 기본 방식은 '자동'이라 아무것도 안 해도 사진 인식이 된다.
import { h } from './dom.js';
import { foldPanel, setFoldStatus, keepOpen, keepInput, dropDrafts } from './fold.js';
import { pickMethod, groqReady, claudeReady } from '../import/method.js';
import { nowIso, formatNumber } from '../model.js';
import { MODELS, maskKey, isValidKeyFormat, testKey } from '../import/claude.js';
import { DEFAULT_GROQ_MODEL, isValidGroqKey, isValidModelId, maskGroqKey, testGroqKey } from '../import/groq.js';
import {
  isSupported as isOcrSupported, isDownloaded as isOcrDownloaded, download as downloadOcr, deleteData as deleteOcrData,
  OCR_ENGINE, OCR_TOTAL_BYTES, OCR_TOTAL_MB,
} from '../import/ocr-local.js';

const CONSOLE_URL = 'https://platform.claude.com/settings/keys';
const GROQ_KEYS_URL = 'https://console.groq.com/keys';

const CONSENT = [
  'Claude 로 사진 인식을 켤까요?',
  '',
  '· 선택한 캡쳐 이미지가 Anthropic(Claude API)으로 전송됩니다.',
  '· 계좌번호·카드번호 등은 가린 뒤 올리세요.',
  '· 요금은 키 주인 계정에 청구됩니다(캡쳐 1장 약 2원, Haiku 기준 추정).',
].join('\n');

export const GROQ_CONSENT = [
  'Groq 무료 AI 로 사진을 읽을까요?',
  '',
  '선택한 사진이 Groq(미국) 서버로 전송돼 인식됩니다. 기본 설정에서는 저장되지 않지만, 장애·남용 조사 때 최대 30일 기록될 수 있어요.',
  'Groq 콘솔 > Data Controls 에서 \'Zero Data Retention\' 을 켜 두세요.',
  '계좌·카드번호가 보이면 가린 뒤 올리세요.',
  '무료 플랜은 요금이 나가지 않아요.',
].join('\n');

const MODES = [
  ['auto', '자동(추천)'],
  ['groq', 'Groq 무료 AI'],
  ['claude', 'Claude(유료)'],
  ['local', '기기 안에서만'],
];

const li = (...c) => h('li', null, ...c);

function claudeHelp() {
  return keepOpen(h('details', { class: 'help' },
    h('summary', null, '도움말: Claude 키 발급 · 안전하게 쓰기'),
    h('ol', { class: 'help-list' },
      li(h('strong', null, '키 발급'), ' — Claude Console → API keys 에서 새 키를 만들어 복사합니다. ',
        h('a', { href: CONSOLE_URL, target: '_blank', rel: 'noopener noreferrer' }, 'Console 열기')),
      li(h('strong', null, '안전하게'), ' — 가계부 전용 ', h('strong', null, '워크스페이스'), '를 만들어 그 안에서 키를 발급하고, ',
        h('strong', null, '만료 기한(예: 30일)'), '을 정하고, Spend limits 에서 ', h('strong', null, '월 사용 한도'), '를 낮게 잡아 두세요.'),
      li(h('strong', null, '유출이 의심되면'), ' — Console 의 API keys 에서 그 키를 Disable 또는 Delete 하고 새 키를 넣으세요.'),
    ),
  ), 'claude-help');
}

function groqHelp() {
  return keepOpen(h('details', { class: 'help' },
    h('summary', null, '도움말: Groq 무료 키 발급 · 데이터 보관 끄기'),
    h('ol', { class: 'help-list' },
      li(h('strong', null, '키 발급(무료, 카드 등록 없음)'), ' — console.groq.com 에 가입 → API Keys → Create API Key → 복사해서 위 칸에 붙여 넣고 ', h('strong', null, '키 저장'), '. ',
        h('a', { href: GROQ_KEYS_URL, target: '_blank', rel: 'noopener noreferrer' }, 'Groq 콘솔 열기')),
      li(h('strong', null, '보관 끄기'), ' — 콘솔 Settings > ', h('strong', null, 'Data Controls'), ' 에서 ', h('strong', null, 'Zero Data Retention'), ' 을 켜 두세요.'),
      li(h('strong', null, '유출이 의심되면'), ' — 콘솔 API Keys 에서 그 키를 삭제하고 새 키를 넣으세요. 무료 플랜이라 요금은 나가지 않지만 무료 한도를 남이 쓸 수 있어요.'),
      li(h('strong', null, '두 번째 기기'), ' — 키는 이 기기에만 저장되고 동기화·백업되지 않아요. 다른 기기는 그 기기의 앱에서 직접 붙여 넣으세요(전달 기능 없음).'),
    ),
  ), 'groq-help');
}

function groqSection(ctx, ai) {
  const { store } = ctx;
  const result = h('p', { class: 'sync-result', 'aria-live': 'polite' });
  const show = (text, tone = 'info') => { result.textContent = text; result.className = `sync-result sync-result-${tone}`; };
  const keyIn = keepInput(h('input', {
    id: 'groq-key', class: 'input', type: 'password', placeholder: ai.groq.apiKey ? '바꾸려면 새 키 붙여넣기' : 'gsk_…',
    autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false',
  }));
  const modelIn = keepInput(h('input', {
    id: 'groq-model', class: 'input', type: 'text', value: ai.groq.model, placeholder: DEFAULT_GROQ_MODEL,
    autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false',
  }));
  const typedKey = () => keyIn.value.replace(/\s+/g, '');
  const typedModel = () => modelIn.value.trim() || DEFAULT_GROQ_MODEL;
  const badKey = '키 형식이 올바르지 않아요(gsk_ 로 시작). 다시 복사해 붙여 넣으세요.';

  let busy = false;
  const testBtn = h('button', {
    type: 'button', class: 'btn',
    onclick: async () => {
      if (busy) return;
      const key = typedKey() || store.getAi().groq.apiKey;
      if (!key) { show('Groq 키를 붙여 넣으세요.', 'error'); return; }
      if (!isValidGroqKey(key)) { show(badKey, 'error'); return; }
      if (!isValidModelId(typedModel())) { show('모델 ID 형식이 올바르지 않아요(예: qwen/qwen3.8-27b).', 'error'); return; }
      busy = true;
      testBtn.disabled = true;
      show('확인 중…');
      const r = await testGroqKey({ apiKey: key, model: typedModel(), isOnline: () => navigator.onLine !== false });
      busy = false;
      testBtn.disabled = false;
      show(r.message, r.ok ? 'ok' : 'error');
    },
  }, '연결 테스트');
  const saveBtn = h('button', {
    type: 'button', class: 'btn btn-primary',
    onclick: () => {
      const key = typedKey();
      const model = typedModel();
      if (!isValidModelId(model)) { show('모델 ID 형식이 올바르지 않아요(예: qwen/qwen3.8-27b).', 'error'); return; }
      if (key && !isValidGroqKey(key)) { show(badKey, 'error'); return; }
      const cur = store.getAi();
      if (!key && !cur.groq.apiKey) { show('Groq 키를 붙여 넣으세요.', 'error'); return; }
      if (key && !cur.groq.consentAt && !window.confirm(GROQ_CONSENT)) return;
      const patch = { model };
      if (key) { patch.apiKey = key; patch.consentAt = cur.groq.consentAt || nowIso(); }
      if (!ctx.safely(() => store.setAi({ groq: patch }))) return;
      dropDrafts('groq-key', 'groq-model');
      ctx.toast(key ? 'Groq 키를 이 기기에 저장했어요. 이제 사진을 올리면 Groq 가 읽어요' : '모델 ID 를 바꿨어요');
      ctx.render();
    },
  }, '키 저장');
  const delBtn = ai.groq.apiKey ? h('button', {
    type: 'button', class: 'btn btn-danger btn-block sync-disconnect',
    onclick: () => {
      if (!window.confirm('이 기기에서 Groq 키를 지울까요? 사진은 기기 안에서 읽게 돼요.')) return;
      if (!ctx.safely(() => store.clearGroqKey())) return;
      ctx.toast('Groq 키를 지웠어요');
      ctx.render();
    },
  }, 'Groq 키 삭제') : null;

  return h('div', { class: 'ai-sub', id: 'ai-groq' },
    h('h3', { class: 'ai-sub-title' }, 'Groq 무료 AI (추천)'),
    h('p', { class: 'muted small' }, '무료 키 하나만 넣으면 사진을 AI 가 정확하게 읽어요. 카드 등록이 없어 요금이 나가지 않아요.'),
    h('div', { class: 'sync-field ai-field' },
      h('label', { for: 'groq-key', class: 'name-label' }, 'Groq API 키'),
      keyIn,
      ai.groq.apiKey ? h('p', { class: 'muted small token-mask' }, `저장된 키: ${maskGroqKey(ai.groq.apiKey)}`) : null),
    h('div', { class: 'sync-field ai-field' },
      h('label', { for: 'groq-model', class: 'name-label' }, '모델 ID (보통 그대로 두세요)'),
      modelIn),
    result,
    h('div', { class: 'btn-row ai-buttons' }, testBtn, saveBtn),
    delBtn,
    groqHelp(),
  );
}

function localSection(ctx, ai) {
  const { store } = ctx;
  const supported = isOcrSupported();
  const status = h('p', { class: 'muted small', 'aria-live': 'polite' }, supported ? '확인 중…' : '이 브라우저는 기기 안 인식을 지원하지 않아요.');
  const progress = h('progress', { class: 'photo-progress', max: '100', hidden: true });
  const getBtn = h('button', { type: 'button', class: 'btn', hidden: true }, `지금 받기 (약 ${OCR_TOTAL_MB}MB)`);
  const delBtn = h('button', { type: 'button', class: 'btn btn-danger', hidden: true }, `기기 안 인식 데이터 삭제 (${OCR_TOTAL_MB}MB)`);
  let ac = null;

  const refresh = async () => {
    if (!supported) return;
    const has = await isOcrDownloaded();
    status.textContent = has
      ? `받아 둠 · ${formatNumber(Math.round(OCR_TOTAL_BYTES / 1e5) / 10)}MB. 오프라인에서도 사진을 읽을 수 있어요.`
      : `아직 안 받음. 첫 사진을 올릴 때 자동으로 받아요(약 ${OCR_TOTAL_MB}MB, 한 번만). Wi-Fi 에서 미리 받아 둘 수도 있어요.`;
    getBtn.hidden = has;
    delBtn.hidden = !has;
    if (!has && store.getAi().local.downloadedAt) ctx.safely(() => store.setAi({ local: { engine: null, downloadedAt: null, bytes: 0 } }));
    setFoldStatus('ai', aiSummary(store));
  };
  getBtn.addEventListener('click', async () => {
    if (ac) { ac.abort(); return; }
    ac = new AbortController();
    getBtn.textContent = '받기 취소';
    progress.hidden = false;
    progress.value = 0;
    try {
      await downloadOcr({ signal: ac.signal, onProgress: (got, total) => { progress.value = Math.floor((got / total) * 100); status.textContent = `받는 중… ${progress.value}%`; } });
      ctx.safely(() => store.setAi({ local: { engine: OCR_ENGINE, downloadedAt: nowIso(), bytes: OCR_TOTAL_BYTES } }));
      ctx.toast('기기 안 인식 데이터를 받았어요');
    } catch (e) {
      ctx.toast(e && e.message ? e.message : '받지 못했어요', { type: 'error', duration: 4000 });
    }
    ac = null;
    progress.hidden = true;
    getBtn.textContent = `지금 받기 (약 ${OCR_TOTAL_MB}MB)`;
    refresh();
  });
  delBtn.addEventListener('click', async () => {
    if (!window.confirm(`기기 안 인식 데이터(${OCR_TOTAL_MB}MB)를 지울까요? 다음에 사진을 올리면 다시 받아요.`)) return;
    await deleteOcrData();
    ctx.safely(() => store.setAi({ local: { engine: null, downloadedAt: null, bytes: 0 } }));
    ctx.toast('기기 안 인식 데이터를 지웠어요');
    refresh();
  });
  refresh();
  return h('div', { class: 'ai-sub', id: 'ai-local' },
    h('h3', { class: 'ai-sub-title' }, '기기 안에서 인식 (키 없이 무료)'),
    h('p', { class: 'muted small' }, '키가 없어도 휴대폰 안에서 글자를 읽어요. 사진이 밖으로 나가지 않아요. AI 보다 덜 정확할 수 있어 저장 전에 한 번 확인하세요.'),
    status,
    progress,
    h('div', { class: 'btn-row ai-buttons' }, getBtn, delBtn),
  );
}

function claudeSection(ctx, ai) {
  const { store } = ctx;
  const result = h('p', { class: 'sync-result', 'aria-live': 'polite' });
  const show = (text, tone = 'info') => { result.textContent = text; result.className = `sync-result sync-result-${tone}`; };

  const toggle = h('input', { id: 'ai-enabled', type: 'checkbox', class: 'switch', checked: ai.enabled });
  toggle.addEventListener('change', () => {
    if (toggle.checked) {
      const cur = store.getAi();
      if (!cur.consentAt && !window.confirm(CONSENT)) { toggle.checked = false; return; }
      if (!ctx.safely(() => store.setAi({ enabled: true, consentAt: cur.consentAt || nowIso() }))) { toggle.checked = false; return; }
      ctx.toast(cur.apiKey ? 'Claude 사진 인식을 켰어요' : '켰어요. 아래에 API 키를 넣어 주세요');
    } else if (ctx.safely(() => store.setAi({ enabled: false }))) {
      ctx.toast('Claude 사진 인식을 껐어요');
    }
    ctx.render();
  });

  const keyIn = keepInput(h('input', {
    id: 'ai-key', class: 'input', type: 'password', placeholder: ai.apiKey ? '바꾸려면 새 키 붙여넣기' : 'sk-ant-…',
    autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false',
  }));
  const typedKey = () => keyIn.value.replace(/\s+/g, '');

  const modelSeg = h('div', { class: 'segmented ai-models', role: 'radiogroup', 'aria-label': '모델' },
    Object.entries(MODELS).map(([id, m]) => {
      const on = ai.model === id;
      return h('button', {
        type: 'button', role: 'radio', class: `seg-btn ai-model${on ? ' active' : ''}`, 'aria-checked': on ? 'true' : 'false',
        onclick: () => { if (ctx.safely(() => store.setAi({ model: id }))) ctx.render(); },
      }, m.label);
    }));

  let busy = false;
  const onTest = async () => {
    if (busy) return;
    const key = typedKey() || store.getAi().apiKey;
    if (!key) { show('API 키를 붙여 넣으세요.', 'error'); return; }
    if (!isValidKeyFormat(key)) { show('키 형식이 올바르지 않아요(sk-ant- 로 시작). 다시 복사해 붙여 넣으세요.', 'error'); return; }
    busy = true;
    testBtn.disabled = true;
    show('확인 중…');
    const r = await testKey({ apiKey: key, model: store.getAi().model, isOnline: () => navigator.onLine !== false });
    busy = false;
    testBtn.disabled = false;
    show(r.message, r.ok ? 'ok' : 'error');
  };
  const onSaveKey = () => {
    const key = typedKey();
    if (!key) { show('API 키를 붙여 넣으세요.', 'error'); return; }
    if (!isValidKeyFormat(key)) { show('키 형식이 올바르지 않아요(sk-ant- 로 시작). 다시 복사해 붙여 넣으세요.', 'error'); return; }
    if (!ctx.safely(() => store.setAi({ apiKey: key }))) return;
    dropDrafts('ai-key');
    ctx.toast('API 키를 이 기기에 저장했어요');
    ctx.render();
  };
  const onDelete = () => {
    if (!window.confirm('이 기기에서 Claude API 키를 지우고 Claude 인식을 끌까요?')) return;
    if (!ctx.safely(() => store.clearAiKey())) return;
    ctx.toast('API 키를 지웠어요');
    ctx.render();
  };
  const testBtn = h('button', { type: 'button', class: 'btn', onclick: onTest }, '연결 테스트');
  const saveBtn = h('button', { type: 'button', class: 'btn btn-primary', onclick: onSaveKey }, '키 저장');

  return keepOpen(h('details', { class: 'ai-sub help', id: 'ai-claude' },
    h('summary', null, 'Claude (유료, 선택)'),
    h('p', { class: 'muted small' }, '본인 Claude API 키로 읽어요(캡쳐 1장 약 2원). Groq 키가 있으면 자동 방식에서는 Groq 를 먼저 써요.'),
    h('div', { class: 'switch-row' }, h('label', { for: 'ai-enabled', class: 'switch-label' }, 'Claude 사용'), toggle),
    h('div', { class: 'sync-field ai-field' },
      h('label', { for: 'ai-key', class: 'name-label' }, 'Claude API 키'),
      keyIn,
      ai.apiKey ? h('p', { class: 'muted small token-mask' }, `저장된 키: ${maskKey(ai.apiKey)}`) : null),
    h('div', { class: 'field-label' }, '모델'),
    modelSeg,
    result,
    h('div', { class: 'btn-row ai-buttons' }, testBtn, saveBtn),
    ai.apiKey ? h('button', { type: 'button', class: 'btn btn-danger btn-block sync-disconnect', onclick: onDelete }, '키 삭제') : null,
    claudeHelp(),
  ), 'ai-claude', ai.enabled || !!ai.apiKey);
}

/** 제목 줄 상태: 지금 사진을 올리면 실제로 쓰일 방식. 고른 방식의 키가 없으면 그것부터 알린다 */
export function aiSummary(store) {
  const ai = store.getAi();
  if (ai.mode === 'groq' && !groqReady(ai)) return { text: 'Groq 키 없음', warn: true };
  if (ai.mode === 'claude' && !claudeReady(ai)) return { text: 'Claude 설정 필요', warn: true };
  const m = pickMethod(ai, { online: navigator.onLine !== false, localSupported: isOcrSupported(), localDownloaded: !!ai.local.downloadedAt });
  if (m === 'livetext') return { text: '자동 인식 안 됨', warn: true };
  return { text: { groq: 'Groq 무료 AI', claude: 'Claude', local: '기기 안에서 인식' }[m] };
}

export function aiPanel(ctx) {
  const { store } = ctx;
  const ai = store.getAi();
  const modeSeg = h('div', { class: 'segmented ai-models ai-mode', role: 'radiogroup', 'aria-label': '인식 방식' },
    MODES.map(([id, label]) => {
      const on = ai.mode === id;
      return h('button', {
        type: 'button', role: 'radio', class: `seg-btn ai-model${on ? ' active' : ''}`, 'aria-checked': on ? 'true' : 'false',
        onclick: () => { if (ctx.safely(() => store.setAi({ mode: id }))) ctx.render(); },
      }, label);
    }));
  return foldPanel('ai', '사진 자동 인식', aiSummary(store),
    h('p', { class: 'muted small' }, '불러오기에서 사진을 찍거나 고르면 자동으로 읽어요. 그대로 두면 Groq 키가 있을 땐 Groq 무료 AI, 없으면 기기 안에서 읽어요.'),
    h('div', { class: 'field-label' }, '방식'),
    modeSeg,
    groqSection(ctx, ai),
    localSection(ctx, ai),
    claudeSection(ctx, ai),
  );
}
