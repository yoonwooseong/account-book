// 설정 > 동기화 (B-007, B-010). 리포·브랜치·토큰 입력, 연결 테스트·저장·해제, 상태, 도움말.
import { h } from './dom.js';
import { parseRepo, isValidBranch, maskToken, testConnection, MSG } from '../github.js';
import { relativeTime, syncSummary } from './syncstatus.js';
import { foldPanel, keepOpen, keepInput, dropDrafts } from './fold.js';
import { joinBlock, openJoin } from './qrjoin.js';
import { openShare, shareBlocked } from './qrshare.js';

const TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new';

// 리포 입력란이 비어 있을 때 채우는 제안값(토큰 아님 · 사용자가 바꿀 수 있음)
const SUGGESTED_REPO = 'yoonwooseong/account-book-data';

function readForm(ctx, repoIn, branchIn, tokenIn) {
  const r = parseRepo(repoIn.value);
  if (!r) return { error: '리포는 owner/repo 형식으로 입력하세요.' };
  const branch = branchIn.value.trim() || 'main';
  if (!isValidBranch(branch)) return { error: '브랜치 이름이 올바르지 않아요.' };
  const typed = tokenIn.value.replace(/\s+/g, '');
  const cur = ctx.store.getConnection();
  const token = typed || (cur ? cur.token : '');
  if (!token) return { error: '토큰을 붙여 넣으세요.' };
  if (!/^[A-Za-z0-9_]+$/.test(token)) return { error: '토큰 형식이 올바르지 않아요. 다시 복사해 붙여 넣으세요.' };
  return { conn: { owner: r.owner, repo: r.repo, branch, token } };
}

function helpBlock() {
  const li = (...c) => h('li', null, ...c);
  return keepOpen(h('details', { class: 'help' },
    h('summary', null, '도움말: 토큰 만들기 · 두 번째 기기 · 암호화 · 분실 시'),
    h('ol', { class: 'help-list' },
      li(h('strong', null, '토큰 만드는 법'), ' — GitHub → Settings → Developer settings → Fine-grained tokens → Generate new token. ',
        'Repository access 는 ', h('strong', null, 'Only select repositories'), ' 로 데이터 리포 1개만 고르고, ',
        'Permissions 의 ', h('strong', null, 'Contents: Read and write'), ' 를 켭니다. 만료는 1년을 권장해요. ',
        h('a', { href: TOKEN_URL, target: '_blank', rel: 'noopener noreferrer' }, '토큰 만들기 페이지 열기')),
      li(h('strong', null, '두 번째 기기 등록'), ' — 연결된 폰에서 다른 폰 연결하기를 띄우고, 새 폰의 앱(홈 화면에 추가한 앱)에서 QR 로 연결을 눌러 찍으세요. ',
        'Safari 탭과 홈 화면 앱은 저장소가 따로라서, 홈 화면 앱에서 연결해야 해요. ',
        '직접 입력한다면 같은 토큰을 붙여 넣고, 암호화한 내역은 결혼기념일과 코드도 입력하세요. ',
        '메신저로 QR 사진·토큰·코드를 보내지 말고, 보냈다면 바로 지우세요.'),
      li(h('strong', null, '내역 암호화'), ' — 켜면 GitHub 에는 암호문만 저장돼요. 결혼기념일과 코드를 모두 잊고 연결된 폰도 없으면 GitHub 데이터는 복구할 수 없어요. ',
        '암호화하기 전에 올린 내역은 GitHub 의 변경 기록(커밋)에 남아 있어요.'),
      li(h('strong', null, '코드를 잃어버렸다면'), ' — 먼저 두 폰의 대시보드 ⚙️ 설정 → 내역 암호화 → 코드 보기를 확인하세요. 어디에도 없지만 폰에 내역이 남아 있으면, 백업을 내보낸 뒤 ',
        h('strong', null, '새 비공개 리포'), '를 만들어(토큰 권한에도 추가) 여기서 리포를 바꾸고 암호화를 다시 시작하세요. 이 폰의 내역이 새 리포로 올라가요.'),
      li(h('strong', null, '폰 분실 · 토큰 유출 시'), ' — GitHub → Settings → Developer settings → Fine-grained tokens 에서 해당 토큰을 ',
        h('strong', null, 'Revoke'), ' → 새 토큰 발급 → 남은 기기에 새 토큰을 입력하세요. 데이터는 리포에 그대로 남고, 암호화 코드는 다시 입력하지 않아도 돼요.'),
      li(h('strong', null, '연결 QR 사진이 새어 나갔을 때'), ' — QR 에는 토큰과 암호화 코드가 들어 있어요. 결혼기념일은 날짜를 하나씩 넣어 보면 몇 분이면 맞힐 수 있으니 내역도 볼 수 있다고 생각하세요. 토큰을 ',
        h('strong', null, 'Revoke'), ' 하고 암호화 코드도 바꿔야 해요. 앱에는 코드만 바꾸는 기능이 아직 없어서, 위의 "코드를 잃어버렸다면" 처럼 새 비공개 리포로 옮겨 암호화를 다시 시작하세요. 이미 받아 간 내역은 막을 수 없어요.'),
      li(h('strong', null, '커밋 작성자'), ' — 두 기기가 같은 토큰을 쓰므로 GitHub 커밋 작성자는 한 사람으로 찍혀요. ',
        '누가 입력했는지는 앱의 입력자 기록(이 기기 사용자)으로 구분해요.'),
    ),
  ), 'sync-help');
}

function formatTime(iso) {
  if (!iso) return '없음';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '없음';
  return `${d.toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })} (${relativeTime(iso)})`;
}

/** 상태 영역만 갱신 (입력 중인 칸을 지우지 않기 위해 화면 전체를 다시 그리지 않음) */
export function refreshSyncInfo(ctx) {
  const box = document.querySelector('[data-sync-info]');
  if (!box) return;
  const st = ctx.sync.getStatus();
  const set = (k, v) => { const el = box.querySelector(`[data-k="${k}"]`); if (el) el.textContent = v; };
  set('last', formatTime(st.lastSyncAt));
  set('pending', st.pending ? `${st.pending.toLocaleString('ko-KR')}건` : '없음');
  set('error', st.lastError || '없음');
  set('state', { syncing: '동기화 중…', offline: '오프라인', error: '실패', ok: '정상', locked: '잠겨 있음', hold: '올리기 멈춤(암호화 선택 필요)', local: '연결 안 됨' }[st.state] || '');
  const err = box.querySelector('[data-k="error"]');
  if (err) err.classList.toggle('text-danger', !!st.lastError);
  const btn = box.querySelector('[data-k="now"]');
  if (btn) btn.disabled = st.state === 'syncing';
}

export function syncPanel(ctx) {
  const { store } = ctx;
  const conn = store.getConnection();
  const result = h('p', { class: 'sync-result', 'aria-live': 'polite' });
  const show = (text, tone = 'info') => {
    result.textContent = text;
    result.className = `sync-result sync-result-${tone}`;
  };

  const repoIn = keepInput(h('input', {
    id: 'sync-repo', class: 'input', type: 'text', placeholder: 'owner/repo',
    value: conn ? `${conn.owner}/${conn.repo}` : SUGGESTED_REPO,
    autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', inputmode: 'url',
  }));
  const branchIn = keepInput(h('input', {
    id: 'sync-branch', class: 'input', type: 'text', placeholder: 'main',
    value: conn ? conn.branch : 'main',
    autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false',
  }));
  const tokenIn = keepInput(h('input', {
    id: 'sync-token', class: 'input', type: 'password',
    placeholder: conn ? '바꾸려면 새 토큰 붙여넣기' : 'github_pat_…',
    autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false',
  }));

  let busy = false;
  const buttons = [];
  const setBusy = (b) => { busy = b; for (const x of buttons) x.disabled = b; };

  const onTest = async () => {
    if (busy) return;
    const f = readForm(ctx, repoIn, branchIn, tokenIn);
    if (f.error) { show(f.error, 'error'); return; }
    setBusy(true);
    show('확인 중…');
    const r = await testConnection(f.conn);
    setBusy(false);
    show(r.warning ? `${r.message} · ⚠️ ${r.warning}` : r.message, r.ok ? (r.warning ? 'warn' : 'ok') : 'error');
  };

  const onSave = async () => {
    if (busy) return;
    const f = readForm(ctx, repoIn, branchIn, tokenIn);
    if (f.error) { show(f.error, 'error'); return; }
    if (conn && (conn.owner !== f.conn.owner || conn.repo !== f.conn.repo || conn.branch !== f.conn.branch) && store.getVault()
      && !window.confirm(`다른 리포로 바꿀까요?\n${VAULT_LOSS}\n\n${NEW_REPO_NOTE}`)) return;
    setBusy(true);
    show('연결 확인 중…');
    const r = await testConnection(f.conn);
    setBusy(false);
    if (!r.canSave) {
      show(r.message, 'error'); // 공개 리포·권한 오류·네트워크 오류는 저장하지 않음
      return;
    }
    ctx.sync.cancel(); // 옛 연결로 진행 중인 동기화가 새 연결 상태를 건드리지 않게
    if (!ctx.safely(() => store.connect(f.conn))) return;
    dropDrafts('sync-repo', 'sync-branch', 'sync-token');
    ctx.toast(r.warning ? `저장했어요. ${r.warning}` : '연결했어요. 동기화를 시작해요', { duration: r.warning ? 4500 : 2600, type: r.warning ? 'error' : 'info' });
    ctx.render();
    await ctx.sync.requestSync();
    // 암호화 여부를 확인했으면 필요한 칸(잠금 풀기 / 암호화하기)을 바로 보여 준다
    const st = ctx.sync.getStatus().vault;
    if (ctx.state.tab === 'settings' && !store.getVault() && (st === 'locked' || st === 'none')) ctx.openVault();
  };

  const VAULT_LOSS = '이 기기에서 암호화 코드도 지워져요. 결혼기념일과 코드를 저장해 두셨나요? 코드가 없으면 GitHub 의 내역을 다시 열 수 없어요.';
  const NEW_REPO_NOTE = '새 리포에는 암호화가 이어지지 않아요. 암호화를 다시 시작하거나 "암호화 없이 올리기"를 고르기 전까지는 올리지 않고, 암호화 없이 올리면 내역이 GitHub 에 그대로 보여요.';

  const onDisconnect = () => {
    const extra = store.getVault() ? `\n${VAULT_LOSS}` : '';
    if (!window.confirm(`연결을 해제할까요?\n이 기기의 토큰과 동기화 정보가 지워져요. 거래 내역은 이 기기에 그대로 남아요.${extra}`)) return;
    ctx.sync.cancel();
    if (!ctx.safely(() => store.disconnect())) return;
    ctx.toast('연결을 해제했어요. 이제 이 기기에만 저장돼요');
    ctx.render();
  };

  const testBtn = h('button', { type: 'button', class: 'btn', onclick: onTest }, '연결 테스트');
  const saveBtn = h('button', { type: 'button', class: 'btn btn-primary', onclick: onSave }, '저장');
  buttons.push(testBtn, saveBtn);

  const field = (id, label, input, extra) => h('div', { class: 'sync-field' },
    h('label', { for: id, class: 'name-label' }, label), input, extra || null);

  let info = null;
  if (conn) {
    const nowBtn = h('button', {
      type: 'button', class: 'btn btn-block', 'data-k': 'now',
      onclick: () => { ctx.sync.requestSync(); },
    }, '지금 동기화');
    const row = (k, label) => h('div', null, h('dt', null, label), h('dd', { 'data-k': k }));
    info = h('div', { class: 'sync-info', 'data-sync-info': '' },
      h('dl', { class: 'kv' },
        row('state', '상태'),
        row('last', '마지막 성공'),
        row('pending', '대기'),
        row('error', '마지막 오류'),
      ),
      nowBtn,
    );
  }

  // 자주 쓰지 않는 직접 입력은 접어 둔다. 토큰을 고쳐야 할 때만 펼쳐서 보여 준다
  const manual = keepOpen(h('details', { class: 'help' },
    h('summary', null, conn ? '연결 정보 바꾸기' : '토큰을 직접 입력해서 연결'),
    field('sync-repo', '리포 (owner/repo)', repoIn),
    field('sync-branch', '브랜치', branchIn),
    field('sync-token', '토큰', tokenIn, conn ? h('p', { class: 'muted small token-mask' }, `저장된 토큰: ${maskToken(conn.token)}`) : null),
    result,
    h('div', { class: 'btn-row' }, testBtn, saveBtn),
    conn ? h('button', { type: 'button', class: 'btn btn-block vault-back', 'data-qr-join': '', onclick: () => openJoin(ctx) }, '다른 폰의 QR 로 연결') : null,
  ), 'sync-manual', !!conn && store.getSyncState().lastError === MSG.auth);

  let share = null;
  if (conn) {
    const blocked = shareBlocked(store);
    share = blocked
      ? h('p', { class: 'muted small qr-blocked', 'data-qr-blocked': '' }, blocked)
      : h('button', { type: 'button', class: 'btn btn-primary btn-block qr-open', 'data-qr-share': '', onclick: () => openShare(ctx) }, '다른 폰 연결하기');
  }

  return foldPanel('sync', '동기화', syncSummary(ctx.sync.getStatus()),
    h('p', { class: 'muted small' }, conn
      ? `연결됨: ${conn.owner}/${conn.repo} (${conn.branch})`
      : '비공개 GitHub 리포에 저장해 두 기기에서 함께 써요. 연결 전에는 이 기기에만 저장돼요.'),
    conn ? null : joinBlock(ctx),
    info,
    share,
    manual,
    conn ? h('button', { type: 'button', class: 'btn btn-danger btn-block sync-disconnect', onclick: onDisconnect }, '연결 해제') : null,
    helpBlock(),
  );
}
