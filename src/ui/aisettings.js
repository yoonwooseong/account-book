// 설정 > AI 사진 인식(선택, B-030). 키는 device.ai 에만 저장(기기 전용 비밀값 — 백업·동기화·로그 제외).
import { h } from './dom.js';
import { nowIso } from '../model.js';
import { MODELS, maskKey, isValidKeyFormat, testKey } from '../import/claude.js';

const CONSOLE_URL = 'https://platform.claude.com/settings/keys';

const CONSENT = [
  'AI 사진 인식을 켤까요?',
  '',
  '· 선택한 캡쳐 이미지가 Anthropic(Claude API)으로 전송됩니다.',
  '· 계좌번호·카드번호 등은 가린 뒤 올리세요.',
  '· 요금은 키 주인 계정에 청구됩니다(캡쳐 1장 약 2원, Haiku 기준 추정).',
].join('\n');

function helpBlock() {
  const li = (...c) => h('li', null, ...c);
  return h('details', { class: 'help' },
    h('summary', null, '도움말: 키 발급 · 안전하게 쓰기 · 두 번째 기기'),
    h('ol', { class: 'help-list' },
      li(h('strong', null, '키 발급'), ' — Claude Console → API keys 에서 새 키를 만들어 복사합니다. ',
        h('a', { href: CONSOLE_URL, target: '_blank', rel: 'noopener noreferrer' }, 'Console 열기')),
      li(h('strong', null, '안전하게'), ' — 가계부 전용 ', h('strong', null, '워크스페이스'), '를 만들어 그 안에서 키를 발급하고, ',
        h('strong', null, '만료 기한(예: 30일)'), '을 정하고, Spend limits 에서 ', h('strong', null, '월 사용 한도'), '를 낮게 잡아 두세요.'),
      li(h('strong', null, '유출이 의심되면'), ' — Console 의 API keys 에서 그 키를 Disable 또는 Delete 하고 새 키를 넣으세요.'),
      li(h('strong', null, '두 번째 기기'), ' — 키는 이 기기에만 저장되고 동기화·백업되지 않아요. 다른 기기는 그 기기의 앱에서 직접 붙여 넣으세요(전달 기능 없음).'),
    ),
  );
}

export function aiPanel(ctx) {
  const { store } = ctx;
  const ai = store.getAi();
  const result = h('p', { class: 'sync-result', 'aria-live': 'polite' });
  const show = (text, tone = 'info') => { result.textContent = text; result.className = `sync-result sync-result-${tone}`; };

  const toggle = h('input', { id: 'ai-enabled', type: 'checkbox', class: 'switch', checked: ai.enabled });
  toggle.addEventListener('change', () => {
    if (toggle.checked) {
      const cur = store.getAi();
      if (!cur.consentAt && !window.confirm(CONSENT)) { toggle.checked = false; return; }
      if (!ctx.safely(() => store.setAi({ enabled: true, consentAt: cur.consentAt || nowIso() }))) { toggle.checked = false; return; }
      ctx.toast(cur.apiKey ? 'AI 사진 인식을 켰어요' : '켰어요. 아래에 API 키를 넣어 주세요');
    } else if (ctx.safely(() => store.setAi({ enabled: false }))) {
      ctx.toast('AI 사진 인식을 껐어요');
    }
    ctx.render();
  });

  const keyIn = h('input', {
    id: 'ai-key', class: 'input', type: 'password', placeholder: ai.apiKey ? '바꾸려면 새 키 붙여넣기' : 'sk-ant-…',
    autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false',
  });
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
    keyIn.value = '';
    ctx.toast('API 키를 이 기기에 저장했어요');
    ctx.render();
  };
  const onDelete = () => {
    if (!window.confirm('이 기기에서 API 키를 지우고 AI 사진 인식을 끌까요?')) return;
    if (!ctx.safely(() => store.clearAiKey())) return;
    ctx.toast('API 키를 지웠어요');
    ctx.render();
  };
  const testBtn = h('button', { type: 'button', class: 'btn', onclick: onTest }, '연결 테스트');
  const saveBtn = h('button', { type: 'button', class: 'btn btn-primary', onclick: onSaveKey }, '키 저장');

  return h('section', { class: 'panel', id: 'ai' },
    h('h2', { class: 'panel-title' }, 'AI 사진 인식 (선택)'),
    h('p', { class: 'muted small' }, '불러오기에서 캡쳐 사진을 바로 올리면 Claude 가 거래를 읽어요. 본인 Claude API 키가 필요하고, 키는 이 기기에만 저장돼요. 꺼져 있어도 붙여넣기(무료)는 쓸 수 있어요.'),
    h('div', { class: 'switch-row' }, h('label', { for: 'ai-enabled', class: 'switch-label' }, '사진 인식 켜기'), toggle),
    [
      h('div', { class: 'sync-field ai-field' },
        h('label', { for: 'ai-key', class: 'name-label' }, 'Claude API 키'),
        keyIn,
        ai.apiKey ? h('p', { class: 'muted small token-mask' }, `저장된 키: ${maskKey(ai.apiKey)}`) : null),
      h('div', { class: 'field-label' }, '모델'),
      modelSeg,
      result,
      h('div', { class: 'btn-row ai-buttons' }, testBtn, saveBtn),
      ai.apiKey ? h('button', { type: 'button', class: 'btn btn-danger btn-block sync-disconnect', onclick: onDelete }, '키 삭제') : null,
    ],
    helpBlock(),
  );
}
