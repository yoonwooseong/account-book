// 앱 진입점: 상태, 탭 전환, 서비스 워커 등록
import * as store from './store.js';
import { currentMonth } from './model.js';
import { clear, toast } from './ui/dom.js';
import { renderDashboard } from './ui/dashboard.js';
import { renderList } from './ui/list.js';
import { renderSettings } from './ui/settings.js';
import { openEntry, closeEntry } from './ui/entry.js';
import { showOnboarding } from './ui/onboarding.js';
import { APP_VERSION } from './version.js';

const state = {
  tab: 'dashboard',
  month: currentMonth(), // 대시보드·내역 공유
  filters: { type: 'all', member: 'all' },
};

const VIEWS = { dashboard: renderDashboard, list: renderList, settings: renderSettings };

const ctx = {
  state,
  store,
  toast,
  render,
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

function render() {
  const view = document.getElementById('view');
  clear(view);
  view.className = `view view-${state.tab}`;
  try {
    VIEWS[state.tab](ctx, view);
  } catch (e) {
    console.error(e);
    view.append(document.createTextNode('화면을 그리는 중 오류가 발생했어요. 새로고침해 주세요.'));
  }
  for (const btn of document.querySelectorAll('.tabbar [data-tab]')) {
    const on = btn.dataset.tab === state.tab;
    btn.classList.toggle('active', on);
    if (on) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  }
}

function setTab(tab) {
  closeEntry();
  if (state.tab !== tab) {
    state.tab = tab;
    window.scrollTo(0, 0);
  }
  render();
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

function bannerLines(res) {
  const lines = [];
  if (res.readOnly) lines.push('새 버전 앱에서 저장한 데이터가 있어요. 앱을 새로고침(업데이트)해 주세요. 그 전까지 저장이 중단됩니다.');
  if (res.corrupt > 0) lines.push(`손상된 저장 데이터 ${res.corrupt}건을 따로 보관했어요. 설정 → 백업 내보내기로 저장해 두세요(원본이 백업에 함께 담겨요).`);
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
  showBanner(bannerLines(res));
  requestPersist();

  bindTabbar();
  render();

  // 다른 탭/창에서 데이터가 바뀌면 다시 그림
  window.addEventListener('storage', (e) => {
    if (e.key && !e.key.startsWith('ab:v1:')) return;
    store.invalidate();
    render();
  });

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

  window.addEventListener('unhandledrejection', (e) => {
    console.error(e.reason);
    toast('알 수 없는 오류가 발생했어요.', { type: 'error' });
  });

  if (!store.getDevice().me) showOnboarding(ctx, () => render());
}

registerServiceWorker();
boot();
