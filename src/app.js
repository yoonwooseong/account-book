// 앱 진입점: 상태, 탭 전환, 서비스 워커 등록
import * as store from './store.js';
import * as sync from './sync.js';
import { currentMonth } from './model.js';
import { clear, toast } from './ui/dom.js';
import { renderDashboard } from './ui/dashboard.js';
import { renderGoal } from './ui/goal.js';
import { renderList } from './ui/list.js';
import { renderSettings, enterSettings, refreshSettingsStatus, vaultNeedsUnlock } from './ui/settings.js';
import { renderImport, confirmLeaveImport, hasPendingReview, openCamera } from './ui/importview.js';
import { openEntry, closeEntry, isEntryOpen, onEntryClosed } from './ui/entry.js';
import { refreshSyncBadges } from './ui/syncstatus.js';
import { refreshSyncInfo } from './ui/syncsettings.js';
import { capture, openFold, resetFolds } from './ui/fold.js';
import { showOnboarding } from './ui/onboarding.js';
import { APP_VERSION } from './version.js';

const state = {
  tab: 'dashboard',
  month: currentMonth(), // 대시보드·내역 공유
  filters: { type: 'all', member: 'all' },
};

const VIEWS = { dashboard: renderDashboard, list: renderList, goal: renderGoal, import: renderImport, settings: renderSettings };

const ctx = {
  state,
  store,
  sync,
  toast,
  render,
  /** 상태 표시 탭 → 설정 > 동기화 */
  openSyncSettings: () => showPanel('sync'),
  /** 암호화 배너·잠김 표시 탭 → 설정 > 내역 암호화 */
  openVault: () => showPanel('vault'),
  /** 불러오기 > 설정 열기 → 설정 > 사진 자동 인식 */
  openAiSettings: () => showPanel('ai'),
  /** 입력 시트의 "여러 건 한 번에 등록 →" */
  goImport() {
    setTab('import');
  },
  closeEntry: () => closeEntry(),
  setTab: (tab) => setTab(tab),
  /** 카메라로 찍기(입력 시트·불러오기 공용). 탭 핸들러 안에서 동기 호출 */
  openCamera: (opts) => openCamera(ctx, opts),
  setMonth(ym) {
    if (ym === state.month) return;
    state.month = ym;
    render();
  },
  openEntry: (opts) => openEntry(ctx, opts),
  /** 저장소 오류를 한국어 토스트로 보여 주고 앱은 계속 동작. 성공 여부 반환 */
  safely(fn) {
    try {
      fn();
      return true;
    } catch (e) {
      if (e instanceof store.StoreError) {
        toast(e.message, { type: 'error', duration: 4500 });
      } else {
        console.error(e);
        toast('알 수 없는 오류가 발생했어요. 다시 시도해 주세요.', { type: 'error' });
      }
      return false;
    }
  },
};

/** 설정으로 가서 그 칸을 펼치고 제목이 보이게 이동 */
function showPanel(id) {
  if (!setTab('settings')) return;
  openFold(id);
  const el = document.getElementById(id);
  if (!el) return;
  const banner = document.getElementById('banner'); // 위에 붙어 있는 배너에 제목이 가리지 않게
  el.style.scrollMarginTop = banner.hidden ? '' : `${banner.offsetHeight + 12}px`;
  el.scrollIntoView({ block: 'start' });
}

let deferredRender = false;
let pointerDown = false;
let idleTimer = null;

/** 입력칸을 벗어난 뒤 잠시 기다렸다 그림: 누르던 버튼의 탭이 무시되거나 옮겨 간 칸의 포커스가 풀리지 않게 */
function renderSoon() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (!deferredRender) return;
    if (pointerDown) renderSoon();
    else renderWhenIdle();
  }, 300);
}

function bindIdleRender() {
  const up = () => { pointerDown = false; };
  document.addEventListener('pointerdown', () => { pointerDown = true; }, true);
  document.addEventListener('pointerup', up, true);
  document.addEventListener('pointercancel', up, true);
  document.getElementById('view').addEventListener('focusout', () => { if (deferredRender) renderSoon(); });
}

/** 입력 시트가 열려 있거나 설정 입력 중이면 끝난 뒤에 다시 그림 (입력값 보존) */
function renderWhenIdle() {
  if (isEntryOpen()) { deferredRender = true; return; }
  const a = document.activeElement;
  if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT') && document.getElementById('view').contains(a)) {
    deferredRender = true; // focusout → renderSoon
    return;
  }
  deferredRender = false;
  render();
}

let renderedTab = null;
let wasLocked = false;

function render() {
  const view = document.getElementById('view');
  const keep = ['settings', 'goal'].includes(state.tab) && renderedTab === state.tab;
  const scrollY = keep ? window.scrollY : 0;
  const focused = keep && document.activeElement.matches('#view summary') ? document.activeElement.parentElement.dataset.fold : null;
  if (keep) capture(view);
  renderedTab = state.tab;
  clear(view);
  view.className = `view view-${state.tab}`;
  try {
    VIEWS[state.tab](ctx, view);
  } catch (e) {
    console.error(e);
    view.append(document.createTextNode('화면을 그리는 중 오류가 발생했어요. 새로고침해 주세요.'));
  }
  if (keep) {
    window.scrollTo(0, scrollY);
    const el = focused && view.querySelector(`[data-fold="${focused}"] > summary`);
    if (el) el.focus({ preventScroll: true });
  }
  for (const btn of document.querySelectorAll('.tabbar [data-tab]')) {
    const on = btn.dataset.tab === (state.tab === 'settings' ? 'dashboard' : state.tab); // 설정은 대시보드의 톱니로 들어간다
    btn.classList.toggle('active', on);
    if (on) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  }
}

/** 탭 전환. 불러오기 검토 중이면 확인 후 떠난다. 반환: 전환했는지 */
function setTab(tab) {
  if (state.tab === 'import' && tab !== 'import' && !confirmLeaveImport()) return false;
  closeEntry();
  if (state.tab !== tab) {
    if (['settings', 'goal'].includes(state.tab)) resetFolds();
    state.tab = tab;
    if (tab === 'settings') {
      enterSettings(ctx);
      wasLocked = vaultNeedsUnlock(store);
    }
    window.scrollTo(0, 0);
  }
  render();
  return true;
}

function bindTabbar() {
  document.querySelector('.tabbar').addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    if (btn.dataset.action === 'add') {
      if (!store.getDevice().me) return;
      openEntry(ctx); // 탭 이벤트 안에서 동기 호출 (iOS 키보드)
      return;
    }
    if (btn.dataset.tab) setTab(btn.dataset.tab);
  });
}

function showBanner(lines) {
  const el = document.getElementById('banner');
  clear(el);
  for (const line of lines) {
    const p = document.createElement('p');
    p.textContent = line;
    el.append(p);
  }
  el.hidden = lines.length === 0;
}

const bannerState = { readOnly: false, corrupt: 0 };
function updateBanner() {
  bannerState.readOnly = store.isReadOnly();
  showBanner(bannerLines(bannerState));
}

function bannerLines(res) {
  const lines = [];
  if (res.readOnly) lines.push('새 버전 앱에서 저장한 데이터가 있어요. 앱을 새로고침(업데이트)해 주세요. 그 전까지 저장이 중단됩니다.');
  if (res.corrupt > 0) lines.push(`손상된 저장 데이터 ${res.corrupt}건을 따로 보관했어요. 대시보드 ⚙️ 설정 → 백업 → 백업 내보내기로 저장해 두세요(원본이 백업에 함께 담겨요).`);
  return lines;
}

async function requestPersist() {
  try {
    if (!navigator.storage || !navigator.storage.persist) return;
    const already = navigator.storage.persisted ? await navigator.storage.persisted() : false;
    if (already) {
      console.info('[storage] 이미 영구 저장소');
      return;
    }
    const granted = await navigator.storage.persist();
    console.info('[storage] persist():', granted);
  } catch (e) {
    console.info('[storage] persist 미지원', e && e.name);
  }
}

// ---------- 서비스 워커 / 업데이트 ----------
// 버전 출처는 src/version.js 의 APP_VERSION 하나. './sw.js?v=<버전>' 으로 등록하면 SW 가 그 값으로 캐시 이름을 만든다.
// 캐시된 옛 JS 는 자기 버전만 알기 때문에, 서버의 최신 version.js 를 따로 확인(?fresh=)해 새 버전 SW 를 등록한다.

const swUrl = (v) => `./sw.js?v=${encodeURIComponent(v)}`;
const workerVersion = (w) => (w ? new URL(w.scriptURL).searchParams.get('v') : null);
let reloadRequested = false;
let updateToastShown = false;
let lastUpdateCheck = 0;

function showUpdateToast(reg) {
  if (updateToastShown) return;
  updateToastShown = true;
  toast('새 버전이 있어요', {
    duration: 0,
    action: {
      label: '새로고침',
      onClick: () => {
        reloadRequested = true;
        if (reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        else window.location.reload();
      },
    },
  });
}

function watchRegistration(reg) {
  if (reg.waiting && navigator.serviceWorker.controller) showUpdateToast(reg);
  reg.addEventListener('updatefound', () => {
    const w = reg.installing;
    if (!w) return;
    w.addEventListener('statechange', () => {
      // controller 가 있어야 "업데이트"(첫 설치는 알리지 않음)
      if (w.state === 'installed' && navigator.serviceWorker.controller) showUpdateToast(reg);
    });
  });
}

/** 서버의 최신 APP_VERSION (오프라인 등 실패 시 null) */
async function fetchLatestVersion() {
  try {
    const mod = await import(`./version.js?fresh=${Date.now()}`);
    return typeof mod.APP_VERSION === 'string' ? mod.APP_VERSION : null;
  } catch (_) {
    return null;
  }
}

async function checkForUpdate(reg) {
  const now = Date.now();
  if (now - lastUpdateCheck < 60 * 1000) return;
  lastUpdateCheck = now;
  if (reg.installing || reg.waiting) return; // 이미 새 버전 대기 중
  const latest = (await fetchLatestVersion()) || APP_VERSION;
  if (workerVersion(reg.active) !== latest) {
    await navigator.serviceWorker.register(swUrl(latest));
  } else {
    await reg.update();
  }
}

async function setupServiceWorker() {
  const sw = navigator.serviceWorker;
  sw.addEventListener('controllerchange', () => {
    if (reloadRequested) window.location.reload();
  });
  let reg = await sw.getRegistration('./');
  if (!reg) reg = await sw.register(swUrl(APP_VERSION));
  watchRegistration(reg);
  await checkForUpdate(reg);
  // iOS 홈 화면 PWA 는 복귀 시 페이지 이동이 없으므로 화면에 돌아올 때마다 확인
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    checkForUpdate(reg).catch((e) => console.info('[sw] 업데이트 확인 실패', e && e.message));
  });
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    setupServiceWorker().catch((e) => {
      console.info('[sw] 등록 실패', e && e.message);
    });
  });
}

function boot() {
  const res = store.init();
  if (res.error) toast(res.error.message, { type: 'error', duration: 5000 });
  else if (res.deviceReset) toast('이 기기 설정이 손상되어 초기화했어요. 동기화를 쓰려면 대시보드 ⚙️ 설정 → 동기화에서 다시 연결해 주세요. 내역을 암호화했다면 결혼기념일과 코드도 다시 입력해야 해요.', { type: 'error', duration: 7000 });
  bannerState.corrupt = res.corrupt;
  updateBanner();
  requestPersist();

  bindTabbar();
  bindIdleRender();
  render();

  // 다른 탭/창에서 데이터가 바뀌면 다시 그림
  window.addEventListener('storage', (e) => {
    if (e.key && !e.key.startsWith('ab:v1:')) return;
    store.invalidate();
    store.recheckReadOnly(); // Sprint 1 리뷰 🟢-3
    if (!store.getConnection()) sync.cancel(); // 다른 탭에서 연결 해제 → 이 탭이 들고 있는 키도 버림
    updateBanner();
    renderWhenIdle();
  });

  // 동기화: 상태 표시 갱신, 상대 기기에서 받은 변경은 새로고침 없이 반영
  onEntryClosed(() => {
    if (deferredRender) { deferredRender = false; render(); }
  });
  sync.onEvent((ev) => {
    if (ev.type === 'status') {
      refreshSyncBadges(ctx);
      refreshSyncInfo(ctx);
      refreshSettingsStatus(ctx);
      if (store.isReadOnly() !== bannerState.readOnly) updateBanner();
    } else if (ev.type === 'remote') {
      renderWhenIdle();
    } else if (ev.type === 'vault') {
      const locked = vaultNeedsUnlock(store);
      if (locked && !wasLocked && state.tab === 'settings') openFold('vault'); // 보는 중에 잠김으로 바뀜
      wasLocked = locked;
      if (state.tab === 'dashboard' || state.tab === 'settings') renderWhenIdle();
    } else if (ev.type === 'notice') {
      toast(ev.message, { duration: 3500 });
    }
  });
  setInterval(() => { refreshSyncBadges(ctx); refreshSyncInfo(ctx); refreshSettingsStatus(ctx); }, 30 * 1000); // '3분 전' 갱신

  // 앱을 켜 둔 채 달이 바뀌면: 보던 달이 '이번 달'이었을 때만 새 이번 달로 갱신
  let lastCurrent = currentMonth();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    const now = currentMonth();
    if (now !== lastCurrent) {
      const wasCurrent = state.month === lastCurrent;
      lastCurrent = now;
      if (wasCurrent) ctx.setMonth(now);
    }
  });

  // 불러오기: 저장 전 검토 내용이 있으면 페이지를 닫기 전에 확인 (데스크톱 브라우저)
  window.addEventListener('beforeunload', (e) => {
    if (!hasPendingReview()) return;
    e.preventDefault();
    e.returnValue = '';
  });
  // 온라인/오프라인이 바뀌면 사진 올리기 버튼 상태 갱신
  const onNet = () => { refreshSettingsStatus(ctx); if (state.tab === 'import') renderWhenIdle(); };
  window.addEventListener('online', onNet);
  window.addEventListener('offline', onNet);

  window.addEventListener('unhandledrejection', (e) => {
    console.error(e.reason);
    toast('알 수 없는 오류가 발생했어요.', { type: 'error' });
  });

  if (!store.getDevice().me) showOnboarding(ctx, () => render());
  sync.start();
}

registerServiceWorker();
boot();
