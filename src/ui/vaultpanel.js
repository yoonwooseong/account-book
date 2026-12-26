// 내역 암호화 화면 (Sprint 4, B-039): 설정 > 내역 암호화 칸 + 대시보드 배너 1개.
import { h } from './dom.js';
import { foldPanel } from './fold.js';
import { isSupported, generateCode, formatCode, isValidDate } from '../vault.js';

const LOSE_MSG = '잊으면 GitHub 데이터는 복구할 수 없어요. 두 분 모두 비밀번호 앱에 저장하세요';
const UNSUPPORTED_MSG = '이 브라우저에서는 암호화를 쓸 수 없어요. 홈 화면에 추가한 앱이나 최신 Safari 에서 https 주소로 열어 주세요.';

// 화면을 다시 그려도 입력값·방금 만든 코드가 사라지지 않게 메모리에만 둔다(저장·로그 없음)
const emptyDraft = (repo) => ({ repo, date: '', code: '', newCode: '', reveal: false, busy: '', error: '' });
let draft = emptyDraft('');

function draftFor(conn) {
  const repo = `${conn.owner}/${conn.repo}@${conn.branch}`;
  if (draft.repo !== repo) draft = emptyDraft(repo);
  return draft;
}

const DROPPED = {
  taken: '다른 폰에서 먼저 암호화해서, 이 폰에서 만든 코드는 쓸 수 없어요. 저장해 뒀다면 지우고, 그 폰의 결혼기념일과 코드를 입력하세요.',
  lost: '이 리포에는 이미 암호화된 내역이 있어서, 이 폰에서 만든 코드는 쓸 수 없어요. 저장해 뒀다면 지우고, 처음 암호화한 코드를 입력하세요.',
};

/** 탭 핸들러 안에서 동기로 불러야 한다(iOS). 응답이 없는 환경도 있어 1.5초 뒤 실패로 본다 */
function copyText(text) {
  try {
    const timeout = new Promise((resolve) => { setTimeout(() => resolve(false), 1500); });
    return Promise.race([navigator.clipboard.writeText(text).then(() => true, () => false), timeout]);
  } catch (_) {
    return Promise.resolve(false);
  }
}

function dateField(d) {
  const input = h('input', { id: 'vault-date', class: 'input', type: 'date', value: d.date, disabled: !!d.busy });
  input.addEventListener('input', () => { d.date = input.value; });
  return h('div', { class: 'sync-field' }, h('label', { for: 'vault-date', class: 'name-label' }, '결혼기념일'), input);
}

const message = (d) => h('p', { class: `sync-result${d.error ? ' sync-result-error' : ''}`, 'aria-live': 'polite', 'data-vault-msg': '' }, d.error || d.busy);
const codeBox = (code) => h('p', { class: 'vault-code', 'data-vault-code': '' }, formatCode(code));

function unlockForm(ctx, d) {
  const dropped = ctx.store.getSyncState().codeDropped;
  const codeIn = h('input', {
    id: 'vault-code', class: 'input', type: 'text', value: d.code, placeholder: 'XXXX-XXXX-XXXX-XXXX', disabled: !!d.busy,
    autocomplete: 'off', autocapitalize: 'characters', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'done',
  });
  codeIn.addEventListener('input', () => { d.code = codeIn.value; });
  const onUnlock = async () => {
    if (d.busy) return;
    d.error = '';
    d.busy = '확인 중…';
    ctx.render();
    let error;
    try {
      error = await ctx.sync.unlockVault(d.date, d.code);
    } catch (e) {
      error = e instanceof ctx.store.StoreError ? e.message : '잠금을 풀지 못했어요. 다시 시도해 주세요';
    }
    d.busy = '';
    d.error = error || '';
    if (!error) {
      d.date = '';
      d.code = '';
      d.newCode = '';
      ctx.toast('잠금을 풀었어요. 내역을 불러올게요');
    }
    if (ctx.state.tab === 'settings') ctx.render();
  };
  codeIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); onUnlock(); } });
  return [
    h('p', { class: 'vault-lead' }, '가계부가 잠겨 있어요. 결혼기념일과 코드를 입력하세요'),
    h('p', { class: 'muted small' }, '코드는 먼저 암호화한 폰의 대시보드 ⚙️ 설정 → 내역 암호화 → 코드 보기에 있어요. 그동안 입력한 내역은 이 기기에 보관돼요.'),
    dropped ? h('p', { class: 'vault-warn', 'data-vault-dropped': '' }, DROPPED[dropped] || DROPPED.taken) : null,
    d.newCode ? h('p', { class: 'muted small' }, `방금 만든 코드(결혼기념일 ${d.date}). 이 기기에 저장되지 않았으니 적어 두세요.`) : null,
    d.newCode ? codeBox(d.newCode) : null,
    dateField(d),
    h('div', { class: 'sync-field' }, h('label', { for: 'vault-code', class: 'name-label' }, '암호화 코드'), codeIn),
    message(d),
    h('button', { type: 'button', class: 'btn btn-primary btn-block', disabled: !!d.busy, onclick: onUnlock }, '잠금 풀기'),
  ];
}

function createForm(ctx, d) {
  if (!d.newCode) {
    const hold = ctx.store.getSyncState().holdPlain;
    return [
      hold ? h('p', { class: 'vault-lead' }, '이 리포에는 아직 올리지 않았어요') : null,
      h('p', { class: 'muted small' }, hold ? '암호화를 쓰던 폰이라 멈춰 뒀어요. 새 코드로 암호화를 시작하면 암호문으로 올라가요.' : '지금은 GitHub 에 내역이 그대로 보여요. 암호화하면 두 분의 폰에서만 읽을 수 있어요. 처음 한 번만 하면 돼요.'),
      dateField(d),
      message(d),
      h('button', {
        type: 'button', class: 'btn btn-primary btn-block',
        onclick: () => {
          d.error = isValidDate(d.date) ? '' : '결혼기념일을 골라 주세요';
          if (!d.error) d.newCode = generateCode();
          ctx.render();
        },
      }, '암호화 코드 만들기'),
      hold ? h('button', {
        type: 'button', class: 'btn btn-block vault-back',
        onclick: () => {
          if (!window.confirm('암호화 없이 올릴까요?\n가맹점과 금액이 GitHub 에 그대로 보이고, 나중에 암호화해도 변경 기록에 남아요.')) return;
          if (!ctx.safely(() => ctx.store.allowPlain())) return;
          ctx.render();
          ctx.sync.requestSync();
        },
      }, '암호화 없이 올리기') : null,
    ];
  }
  const onStart = async () => {
    if (d.busy) return;
    const copying = copyText(formatCode(d.newCode));
    d.error = '';
    d.busy = '암호화하는 중… 앱을 닫지 마세요';
    ctx.render();
    const copied = await copying;
    try {
      await ctx.sync.startVault(d.date, d.newCode);
    } catch (e) {
      d.error = e instanceof ctx.store.StoreError ? e.message : '암호화를 시작하지 못했어요. 다시 시도해 주세요';
    }
    d.busy = '';
    const v = ctx.store.getVault();
    const saved = !!v && v.code === d.newCode && v.date === d.date;
    if (saved) {
      d.reveal = !copied; // 복사가 안 됐으면 코드를 계속 보여 준다
      const st = ctx.sync.getStatus();
      const stopped = st.state === 'offline' ? '인터넷이 연결되면 암호화를 마칠게요' : '암호화를 아직 마치지 못했어요';
      const text = ctx.store.isSealed() ? '암호화했어요' : stopped;
      ctx.toast(copied ? `${text}. 코드를 복사했어요` : `${text}. 코드를 복사하지 못했으니 직접 적어 두세요`, { duration: 4500 });
    }
    // 코드가 기기에 실제로 저장됐거나, 쓸 수 없게 되어 버린 경우에만 화면에서 지운다
    if (saved || ctx.store.getSyncState().codeDropped) {
      d.newCode = '';
      d.date = '';
      d.error = '';
    } else if (!d.error) {
      d.error = '코드를 이 기기에 저장하지 못했어요. 코드를 적어 둔 뒤 다시 시도해 주세요';
    }
    if (ctx.state.tab === 'settings') ctx.render();
  };
  return [
    h('p', { class: 'muted small' }, `결혼기념일 ${d.date} 과 아래 코드가 있어야 내역을 열 수 있어요.`),
    codeBox(d.newCode),
    h('p', { class: 'vault-warn' }, LOSE_MSG),
    message(d),
    h('button', { type: 'button', class: 'btn btn-primary btn-block', disabled: !!d.busy, onclick: onStart }, '코드 복사하고 암호화 시작'),
    h('button', {
      type: 'button', class: 'btn btn-block vault-back', disabled: !!d.busy, onclick: () => { d.newCode = ''; d.error = ''; ctx.render(); },
    }, '날짜 다시 고르기'),
  ];
}

/** 저장된 코드 보기 (다시 누르면 숨김) */
function codeView(ctx, d, v) {
  const toggle = h('button', {
    type: 'button', class: 'btn btn-block', 'aria-expanded': d.reveal ? 'true' : 'false',
    onclick: () => { d.reveal = !d.reveal; ctx.render(); },
  }, d.reveal ? '코드 숨기기' : '코드 보기');
  if (!d.reveal) return [toggle];
  return [
    h('p', { class: 'muted small' }, `결혼기념일 ${v.date}`),
    codeBox(v.code),
    h('p', { class: 'vault-warn' }, LOSE_MSG),
    h('div', { class: 'btn-col' },
      h('button', {
        type: 'button', class: 'btn btn-block',
        onclick: async () => {
          const ok = await copyText(formatCode(v.code));
          ctx.toast(ok ? '코드를 복사했어요' : '복사하지 못했어요. 코드를 직접 적어 두세요');
        },
      }, '코드 복사'),
      toggle),
  ];
}

function body(ctx, d) {
  const { store } = ctx;
  const v = store.getVault();
  const state = store.getSyncState().vault;
  if (v && !d.busy && v.code === d.newCode) d.newCode = ''; // 기기에 저장된 코드는 '코드 보기' 로만 보여 준다
  if (state === 'locked' && !(v && v.pending)) {
    if (!isSupported()) return [h('p', { class: 'vault-lead' }, '가계부가 잠겨 있어요'), h('p', { class: 'muted small' }, UNSUPPORTED_MSG)];
    // 리포의 vault 가 바뀐 경우: 이 기기에 저장된 옛 코드도 계속 볼 수 있게 둔다
    return [...unlockForm(ctx, d), v ? h('div', { class: 'vault-old' }, h('p', { class: 'muted small' }, '이 기기에 저장된 코드'), codeView(ctx, d, v)) : null];
  }
  if (d.newCode && (!v || d.busy)) return createForm(ctx, d);
  if (v && !store.isSealed()) {
    const st = ctx.sync.getStatus();
    const left = store.getSyncState().plainLeft;
    let progress = 'GitHub 의 파일을 확인하고 있어요.';
    if (v.pending) progress = '아직 GitHub 에 적용되지 않았어요.';
    else if (left && left.length) progress = `아직 암호문으로 확인되지 않은 파일이 ${left.length}개 있어요.`;
    const failed = st.state === 'error' && st.lastError;
    return [
      h('p', { class: 'vault-lead' }, '암호화 마무리 중'),
      h('p', { class: 'muted small' }, `${progress} ${st.state === 'offline' ? '인터넷이 연결되면 자동으로 이어져요.' : failed ? '아래 문제가 해결되면 이어져요.' : ''}`),
      failed ? h('p', { class: 'vault-warn', 'data-vault-reason': '' }, st.lastError) : null,
      ...codeView(ctx, d, v),
    ];
  }
  if (v) {
    return [
      h('p', { class: 'vault-lead' }, '암호화됨'),
      h('p', { class: 'muted small' }, 'GitHub 에는 암호문만 저장돼요. 새 폰은 동기화 칸의 다른 폰 연결하기로 연결하세요.'),
      ...codeView(ctx, d, v),
    ];
  }
  if (!isSupported()) return [h('p', { class: 'muted small' }, UNSUPPORTED_MSG)];
  if (state === 'none') return createForm(ctx, d);
  return [h('p', { class: 'muted small' }, 'GitHub 연결을 확인하는 중이에요. 동기화가 되면 여기서 이어서 할 수 있어요.')];
}

/** 제목 줄 상태. body() 와 같은 순서로 판단한다. 날짜·코드는 넣지 않는다 */
export function vaultSummary(store) {
  const v = store.getVault();
  const state = store.getSyncState().vault;
  if (state === 'locked' && !(v && v.pending)) return { text: '잠겨 있음', warn: true };
  if (v) return { text: store.isSealed() ? '암호화됨' : '마무리 중' };
  if (!isSupported()) return { text: '이 브라우저 미지원', warn: true };
  return state === 'none' ? { text: '암호화 안 함', warn: true } : { text: '확인 중' };
}

/** 새 코드를 만들고 아직 암호화를 시작하지 않았는지 */
export function hasUnusedCode(ctx) {
  const conn = ctx.store.getConnection();
  return !!conn && !!draftFor(conn).newCode && !ctx.store.getVault();
}

/** 설정 > 내역 암호화. 동기화 연결 전에는 null */
export function vaultPanel(ctx) {
  const conn = ctx.store.getConnection();
  if (!conn) return null;
  return foldPanel('vault', '내역 암호화', vaultSummary(ctx.store), body(ctx, draftFor(conn)));
}

/** 대시보드 배너: 잠김이면 입력 안내, 암호화 전이면 권유(나중에 → 7일 숨김). 해당 없으면 null */
export function vaultBanner(ctx) {
  const { store } = ctx;
  if (!store.getConnection()) return null;
  const state = store.getSyncState().vault;
  if (state === 'locked') {
    return h('button', { type: 'button', class: 'vault-banner vault-banner-locked', onclick: () => ctx.openVault() },
      '가계부가 잠겨 있어요 · 결혼기념일과 코드를 입력하세요');
  }
  if (ctx.sync.getStatus().state === 'hold') {
    return h('button', { type: 'button', class: 'vault-banner vault-banner-locked', onclick: () => ctx.openVault() },
      '새 리포에 아직 올리지 않았어요 · 암호화를 시작하세요');
  }
  if (state !== 'none' || store.getVault() || !isSupported() || store.isVaultOfferSnoozed()) return null;
  return h('div', { class: 'vault-banner' },
    h('button', { type: 'button', class: 'vault-banner-main', onclick: () => ctx.openVault() }, '내역 암호화하기'),
    h('button', {
      type: 'button', class: 'vault-banner-later',
      onclick: () => { if (ctx.safely(() => store.snoozeVaultOffer())) ctx.render(); },
    }, '나중에'));
}
