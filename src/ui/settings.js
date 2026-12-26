// SC-4 설정 (B-005 백업, B-006 기기 사용자·멤버 이름)
import { h } from './dom.js';
import { MEMBERS, DEVICE_USERS, MEMBER_NAME_MAX, charCount, todayLocal } from '../model.js';
import { APP_VERSION, SPRINT } from '../version.js';
import { syncPanel, refreshSyncInfo } from './syncsettings.js';
import { syncSummary } from './syncstatus.js';
import { foldPanel, resetFolds, openFold, setFoldStatus, keepInput, setSaved } from './fold.js';
import { renamePanel } from './rename.js';
import { vaultPanel, vaultSummary, hasUnusedCode } from './vaultpanel.js';
import { aiPanel, aiSummary } from './aisettings.js';

/** 설정 탭에 들어올 때: 모두 접고, 조치가 필요한 칸만 펼친다 */
export function enterSettings(ctx) {
  resetFolds();
  const st = ctx.sync.getStatus();
  if (vaultNeedsUnlock(ctx.store)) { openFold('vault'); return; } // 동기화 오류가 겹쳐도 잠금 해제가 먼저
  if (hasUnusedCode(ctx) || st.state === 'hold') openFold('vault');
  if (st.state === 'local' || st.state === 'error') openFold('sync');
}

export function vaultNeedsUnlock(store) {
  const v = store.getVault();
  return !!store.getConnection() && store.getSyncState().vault === 'locked' && !(v && v.pending);
}

/** 화면을 다시 그리지 않고 제목 줄 상태만 갱신 */
export function refreshSettingsStatus(ctx) {
  setFoldStatus('sync', syncSummary(ctx.sync.getStatus()));
  setFoldStatus('vault', vaultSummary(ctx.store));
  setFoldStatus('ai', aiSummary(ctx.store));
}

const nameSummary = (settings) => ({ text: DEVICE_USERS.map((m) => settings.members[m].name).join(' · ') });

export function renderSettings(ctx, root) {
  const { store } = ctx;
  const settings = store.getSettings();
  const device = store.getDevice();

  // 이 기기 사용자
  const meSeg = h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': '이 기기 사용자' },
    DEVICE_USERS.map((m) => {
      const on = device.me === m;
      return h('button', {
        type: 'button', role: 'radio', 'data-me': m, class: `seg-btn${on ? ' active' : ''}`, 'aria-checked': on ? 'true' : 'false',
        style: on ? { background: settings.members[m].color, borderColor: settings.members[m].color } : null,
        onclick: () => {
          if (ctx.safely(() => store.setMe(m))) {
            ctx.toast(`이 기기 사용자: ${store.getSettings().members[m].name}`);
            ctx.render();
          }
        },
      }, settings.members[m].name);
    }),
  );

  // 표시 이름
  const nameFields = MEMBERS.map((m) => {
    const id = `name-${m}`;
    const err = h('p', { class: 'field-error', 'aria-live': 'polite' });
    const input = keepInput(h('input', {
      // maxlength 는 이모지(2~4 코드 단위)를 허용하려고 여유 있게, 실제 제한은 글자 수 검증
      id, class: 'input', type: 'text', maxlength: String(MEMBER_NAME_MAX * 2), value: settings.members[m].name,
      autocomplete: 'off', enterkeyhint: 'done',
    }));
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } });
    input.addEventListener('change', () => {
      const v = input.value.trim();
      const len = charCount(v);
      if (len < 1 || len > MEMBER_NAME_MAX) {
        err.textContent = `1~${MEMBER_NAME_MAX}자로 입력해 주세요.`;
        return;
      }
      err.textContent = '';
      if (v === store.getSettings().members[m].name) return;
      if (ctx.safely(() => store.updateMemberNames({ [m]: v }))) {
        // 전체를 다시 그리면 이어서 누른 제목의 탭이 사라지므로 바뀐 글자만 고친다
        setSaved(input, v);
        setFoldStatus('names', nameSummary(store.getSettings()));
        const meBtn = document.querySelector(`[data-me="${m}"]`);
        if (meBtn) meBtn.textContent = v;
        ctx.toast('이름을 바꿨어요');
      }
    });
    return h('div', { class: 'name-field' },
      h('label', { for: id, class: 'name-label' },
        h('span', { class: 'dot', style: { background: settings.members[m].color } }),
        { husband: '남편', wife: '아내', joint: '공동' }[m]),
      input,
      err,
    );
  });

  // 백업
  const fileInput = h('input', { type: 'file', accept: '.json,application/json', class: 'visually-hidden', tabindex: '-1', 'aria-hidden': 'true' });
  fileInput.addEventListener('change', () => onImportFile(ctx, fileInput));

  const months = store.listMonths();
  const txCount = store.getAllTransactions().length;
  const corruptCount = store.listCorrupt().length;

  root.append(
    h('header', { class: 'topbar' },
      h('button', { type: 'button', class: 'icon-btn back-btn', 'aria-label': '대시보드로 돌아가기', onclick: () => ctx.setTab('dashboard') }, '‹'),
      h('h1', { class: 'page-title' }, '설정')),
    h('section', { class: 'panel' },
      h('h2', { class: 'panel-title' }, '이 기기 사용자'),
      h('p', { class: 'muted small' }, '새 거래의 기본 사용자와 입력자 기록에 쓰여요.'),
      meSeg,
    ),
    foldPanel('names', '표시 이름', nameSummary(settings),
      h('p', { class: 'muted small' }, `1~${MEMBER_NAME_MAX}자. 바꿔도 기존 내역은 그대로 유지돼요.`),
      nameFields,
    ),
    renamePanel(ctx),
    syncPanel(ctx),
    vaultPanel(ctx) || '',
    aiPanel(ctx),
    foldPanel('backup', '백업', corruptCount > 0
      ? { text: `손상 데이터 ${corruptCount}건`, warn: true }
      : { text: `거래 ${txCount.toLocaleString('ko-KR')}건` },
      h('p', { class: 'muted small' }, store.getConnection()
        ? `이 기기: 거래 ${txCount.toLocaleString('ko-KR')}건 · ${months.length}개월. GitHub 와 동기화 중이지만, 가끔 백업 파일도 만들어 두면 안심이에요.`
        : `지금은 이 기기에만 저장돼요 (거래 ${txCount.toLocaleString('ko-KR')}건 · ${months.length}개월). 아이폰은 저장소가 지워질 수 있으니 가끔 백업해 두세요.`),
      corruptCount > 0
        ? h('p', { class: 'field-error' }, `손상된 저장 데이터 ${corruptCount}건을 따로 보관 중이에요. 백업을 내보내면 원본이 함께 담겨요.`)
        : null,
      h('div', { class: 'btn-col' },
        h('button', { type: 'button', class: 'btn btn-block', onclick: () => onExport(ctx) }, '백업 내보내기 (JSON)'),
        h('button', { type: 'button', class: 'btn btn-block', onclick: () => fileInput.click() }, '백업 가져오기'),
      ),
      fileInput,
    ),
    h('section', { class: 'panel' },
      h('h2', { class: 'panel-title' }, '앱 정보'),
      h('p', { class: 'muted' }, `v${APP_VERSION} · ${SPRINT}`),
    ),
  );
  refreshSyncInfo(ctx);
}

async function onExport(ctx) {
  let json;
  if (!ctx.safely(() => { json = JSON.stringify(ctx.store.exportBackup(), null, 2); })) return;
  const name = `account-book-backup-${todayLocal().replace(/-/g, '')}.json`;
  const blob = new Blob([json], { type: 'application/json' });

  // 아이폰: 공유 시트(파일 앱에 저장 등). 미지원이면 다운로드 링크.
  try {
    const file = new File([blob], name, { type: 'application/json' });
    const touch = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    if (touch && navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: '우리집 가계부 백업' });
      ctx.toast('백업 파일을 내보냈어요');
      return;
    }
  } catch (e) {
    if (e && e.name === 'AbortError') return; // 사용자가 공유 취소
    console.info('[backup] 공유 불가, 다운로드로 대체', e && e.name);
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  ctx.toast('백업 파일을 내보냈어요');
}

async function onImportFile(ctx, input) {
  const file = input.files && input.files[0];
  input.value = '';
  if (!file) return;
  let obj;
  try {
    obj = JSON.parse(await file.text());
  } catch (e) {
    ctx.toast('JSON 파일을 읽지 못했어요. 백업 파일이 맞는지 확인해 주세요.', { type: 'error', duration: 4000 });
    return;
  }
  let parsed;
  if (!ctx.safely(() => { parsed = ctx.store.parseBackup(obj); })) return;
  const extra = parsed.count !== parsed.liveCount ? ` (삭제 기록 ${parsed.count - parsed.liveCount}건 포함)` : '';
  if (!window.confirm(`${parsed.count.toLocaleString('ko-KR')}건을 합칩니다${extra}. 기존 내역은 지워지지 않아요. 계속할까요?`)) return;
  let res;
  if (!ctx.safely(() => { res = ctx.store.applyBackup(parsed); })) return;
  const msg = res.added + res.updated === 0 && !res.settingsUpdated
    ? '새로 합칠 내역이 없어요 (이미 모두 있음)'
    : `가져오기 완료: 추가 ${res.added}건 · 갱신 ${res.updated}건${res.settingsUpdated ? ' · 설정 갱신' : ''}`;
  ctx.toast(msg, { duration: 3500 });
  ctx.render();
}
