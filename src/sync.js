// GitHub 동기화 (B-008 ~ B-010).
// 1) 루트·transactions 목록으로 원격 sha 확인 → 2) 로컬 sha 와 다른 파일만 GET → 검증 → merge
// 3) dirty 파일을 하나씩(직렬) PUT. 409 / 422(sha) → 재GET → merge → 재PUT (최대 3회, 0.5s·1s·2s)
// 토큰은 store.getConnection() → github.createClient 로만 전달되고, 여기서는 출력하지 않는다.
import * as store from './store.js';
import { createClient, GitHubError, MSG } from './github.js';
import { monthOf, nowIso, validateTransaction, validateSettings } from './model.js';
import { SCHEMA_VERSION } from './version.js';

export const VERSION_MSG = '새 버전 앱으로 저장된 데이터예요. 앱을 새로고침(업데이트)하세요';
export const SETTINGS_ADOPTED_MSG = '공유 설정(이름·카테고리)을 불러왔어요';
const formatMsg = (path) => `원격 파일 형식 오류: ${path}`;

const cfg = {
  fetch: null, // 테스트용 대체 fetch (null 이면 전역 fetch)
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  retryDelays: [500, 1000, 2000],
  debounceMs: 2000,
  throttleMs: 30000,
  isOnline: () => typeof navigator === 'undefined' || navigator.onLine !== false,
};

/** 테스트용 설정 덮어쓰기 */
export function configure(patch) {
  Object.assign(cfg, patch);
}

// ---------- 상태 / 이벤트 ----------
// state: local(연결 안 됨) | syncing | ok | offline | error

let running = null;
let again = false;
let gen = 0; // 연결 해제 시 증가 → 진행 중 동기화 결과를 버린다
let outcome = null; // 마지막 동기화 결과: 'ok' | 'offline' | 'error' | null
let lastStartAt = 0;
let debounceTimer = null;
const listeners = new Set();

/** fn({ type: 'status' | 'remote' | 'notice', message? }). 반환: 구독 해제 */
export function onEvent(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit(ev) {
  for (const fn of listeners) {
    try { fn(ev); } catch (e) { console.warn('[sync] 이벤트 처리 실패', e && e.name); }
  }
}

export function getStatus() {
  const conn = store.getConnection();
  const st = store.getSyncState();
  const pending = store.pendingCount();
  let state;
  if (!conn) state = 'local';
  else if (running) state = 'syncing';
  else if (!cfg.isOnline()) state = 'offline';
  else state = outcome || (st.lastError ? 'error' : 'ok');
  return { state, pending, dirty: st.dirty.length, lastSyncAt: st.lastSyncAt, lastError: st.lastError };
}

// ---------- 원격 데이터 검증 (B-008) ----------

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** 반환 { file } | { error: 'format' | 'version' } */
export function parseRemoteMonth(text, ym) {
  if (typeof text !== 'string') return { error: 'format' };
  let obj;
  try { obj = JSON.parse(text); } catch (_) { return { error: 'format' }; }
  if (!isObj(obj)) return { error: 'format' };
  if (Number(obj.schemaVersion) > SCHEMA_VERSION) return { error: 'version' };
  if (!Array.isArray(obj.transactions) || obj.month !== ym) return { error: 'format' };
  const seen = new Set();
  const limit = Date.now() + 24 * 60 * 60 * 1000;
  let future = 0;
  for (const tx of obj.transactions) {
    if (validateTransaction(tx) || monthOf(tx.date) !== ym || seen.has(tx.id)) return { error: 'format' };
    seen.add(tx.id);
    if (Date.parse(tx.updatedAt) > limit) future += 1;
  }
  // data-schema §5: 기기 시계가 크게 틀린 기록은 경고만 (LWW 는 그대로)
  if (future) console.warn(`[sync] ${ym}: updatedAt 이 미래(현재+1일 초과)인 거래 ${future}건`);
  return { file: obj };
}

/** 반환 { settings } | { error: 'format' | 'version' } */
export function parseRemoteSettings(text) {
  if (typeof text !== 'string') return { error: 'format' };
  let obj;
  try { obj = JSON.parse(text); } catch (_) { return { error: 'format' }; }
  const v = validateSettings(obj);
  if (v) return { error: v.code === 'version' ? 'version' : 'format' };
  return { settings: obj };
}

// ---------- 동기화 본체 ----------

class Aborted extends Error {}

const FATAL = new Set(['auth', 'forbidden', 'notfound', 'network', 'server', 'ratelimit']);

function commitMessage(path) {
  const me = store.getDevice().me || 'unknown';
  return `[app] ${path} 갱신 (${me})`; // 거래 내용(금액·가맹점)은 넣지 않는다
}

async function runOnce() {
  const myGen = gen;
  const alive = () => { if (myGen !== gen) throw new Aborted(); };
  const conn = store.getConnection();
  if (!conn) { outcome = null; return; }
  if (store.isReadOnly()) {
    outcome = 'error';
    store.setSyncMeta({ lastError: VERSION_MSG });
    return;
  }
  if (!cfg.isOnline()) { outcome = 'offline'; return; }

  const client = createClient(conn, { fetch: cfg.fetch || undefined });
  const errors = [];
  const blockedPaths = new Set(); // 형식 오류·상위 버전: merge 도 PUT 도 하지 않음
  let remoteChanged = false;

  const handleBad = (path, kind) => {
    blockedPaths.add(path);
    if (kind === 'version') {
      store.markReadOnly();
      if (!errors.includes(VERSION_MSG)) errors.push(VERSION_MSG);
    } else {
      errors.push(formatMsg(path));
    }
  };

  /** 원격 파일을 받아 merge. 반환 { needsPush, sha } | null(원격 없음) | false(검증 실패) */
  const pull = async (path, { firstSettings = false } = {}) => {
    const r = await client.getFile(path);
    alive();
    if (!r) {
      store.markRemoteMissing(path);
      return null;
    }
    if (path === store.SETTINGS_PATH) {
      const p = parseRemoteSettings(r.text);
      if (p.error) { handleBad(path, p.error); return false; }
      const res = store.applyRemoteSettings(p.settings, r.sha, { force: firstSettings });
      if (res.adopted) {
        remoteChanged = true;
        if (firstSettings) emit({ type: 'notice', message: SETTINGS_ADOPTED_MSG });
      }
      return { needsPush: res.needsPush, sha: r.sha };
    }
    const ym = store.monthOfPath(path);
    const p = parseRemoteMonth(r.text, ym);
    if (p.error) { handleBad(path, p.error); return false; }
    const res = store.applyRemoteMonth(ym, p.file, r.sha);
    if (res.changed) remoteChanged = true;
    return { needsPush: res.needsPush, sha: r.sha };
  };

  /** dirty 파일 1개 PUT (충돌 시 재병합 후 재시도) */
  const push = async (path) => {
    let sha = store.getSyncState().sha[path] || null;
    for (let attempt = 0; ; attempt += 1) {
      const ym = store.monthOfPath(path);
      const text = path === store.SETTINGS_PATH ? store.serializeSettings() : store.serializeMonth(ym);
      try {
        const newSha = await client.putFile(path, text, sha, commitMessage(path));
        alive();
        store.markPushed(path, newSha, text);
        return;
      } catch (e) {
        if (e instanceof Aborted) throw e;
        if (e instanceof GitHubError && e.kind === 'conflict' && attempt < cfg.retryDelays.length) {
          console.info(`[sync] ${path} PUT ${e.status} → 다시 받아 병합 (${attempt + 1}/${cfg.retryDelays.length})`);
          await cfg.sleep(cfg.retryDelays[attempt]);
          alive();
          const r = await pull(path);
          if (r === false) return; // 원격 형식 오류 → 덮어쓰지 않음
          if (r === null) { sha = null; continue; }
          if (!r.needsPush) return; // 원격에 이미 모두 반영됨
          sha = r.sha;
          continue;
        }
        if (e instanceof GitHubError && e.kind === 'forbidden') throw new GitHubError('forbidden', e.status, MSG.readonly);
        throw e;
      }
    }
  };

  try {
    // 1. 목록 (루트: settings.json sha, transactions/: 월 파일 sha)
    const root = await client.listDir('');
    alive();
    if (root === null) throw new GitHubError('notfound', 404);
    const settingsEntry = root.find((x) => x.path === store.SETTINGS_PATH && x.type === 'file');
    const hasTxDir = root.some((x) => x.path === 'transactions' && x.type === 'dir');
    let remoteTx = [];
    if (hasTxDir) {
      const list = await client.listDir('transactions');
      alive();
      remoteTx = (list || []).filter((x) => x.type === 'file' && store.monthOfPath(x.path));
    }

    // 2. pull — settings (첫 연결이면 원격 우선)
    let st = store.getSyncState();
    const firstSettings = !st.sha[store.SETTINGS_PATH];
    if (!settingsEntry) {
      store.markRemoteMissing(store.SETTINGS_PATH);
    } else if (firstSettings || st.sha[store.SETTINGS_PATH] !== settingsEntry.sha) {
      await pull(store.SETTINGS_PATH, { firstSettings });
    }

    // 2. pull — 바뀐 달만
    st = store.getSyncState();
    const remotePaths = new Set(remoteTx.map((x) => x.path));
    for (const f of remoteTx) {
      if (store.isReadOnly()) break;
      if (st.sha[f.path] !== f.sha) await pull(f.path);
    }
    for (const path of Object.keys(st.sha)) {
      if (store.monthOfPath(path) && !remotePaths.has(path)) store.markRemoteMissing(path);
    }

    // 3. push — 직렬
    if (!store.isReadOnly()) {
      const dirty = store.getSyncState().dirty.slice();
      for (const path of dirty) {
        if (blockedPaths.has(path)) continue;
        if (path !== store.SETTINGS_PATH && !store.monthOfPath(path)) continue;
        try {
          await push(path);
        } catch (e) {
          if (e instanceof Aborted) throw e;
          if (e instanceof GitHubError && FATAL.has(e.kind)) throw e;
          if (e instanceof GitHubError && e.kind === 'conflict') errors.push(`${path}: ${MSG.conflict}`);
          else if (e instanceof GitHubError) errors.push(`${path}: ${e.message}`);
          else if (e instanceof store.StoreError) errors.push(e.message);
          else throw e;
        }
        if (store.isReadOnly()) break;
      }
    }

    if (errors.length) {
      outcome = 'error';
      store.setSyncMeta({ lastError: errors.join(' / ') });
    } else {
      outcome = 'ok';
      store.setSyncMeta({ lastSyncAt: nowIso(), lastError: null });
    }
  } catch (e) {
    if (e instanceof Aborted) return;
    if (e instanceof GitHubError) {
      console.info('[sync] 실패', e.kind, e.status); // 메시지·헤더·토큰 없음
      if (e.kind === 'network') {
        outcome = 'offline';
        store.setSyncMeta({ lastError: MSG.network });
      } else {
        outcome = 'error';
        store.setSyncMeta({ lastError: e.message });
      }
    } else if (e instanceof store.StoreError) {
      outcome = 'error';
      store.setSyncMeta({ lastError: e.message });
    } else {
      console.error('[sync] 예상하지 못한 오류', e && e.name);
      outcome = 'error';
      try { store.setSyncMeta({ lastError: '동기화 중 알 수 없는 오류가 발생했어요' }); } catch (_) { /* 무시 */ }
    }
  } finally {
    if (remoteChanged && myGen === gen) emit({ type: 'remote' });
  }
}

/**
 * 동기화 요청. 한 번에 하나만 돌고, 진행 중에 다시 요청되면 끝난 뒤 1회만 더 실행한다.
 * 반환: 이번(또는 진행 중인) 동기화가 끝나면 resolve 되는 Promise
 */
export function requestSync() {
  clearTimeout(debounceTimer);
  debounceTimer = null;
  if (!store.getConnection()) {
    outcome = null;
    emit({ type: 'status' });
    return Promise.resolve();
  }
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    await null; // running 이 할당된 뒤 상태를 알리도록 (state: syncing)
    try {
      do {
        again = false;
        lastStartAt = Date.now();
        emit({ type: 'status' });
        await runOnce();
      } while (again && store.getConnection());
    } finally {
      running = null;
      emit({ type: 'status' });
    }
  })();
  return running;
}

/** 저장 후 2초 디바운스 */
export function scheduleSync() {
  emit({ type: 'status' }); // 대기 건수 즉시 반영
  if (!store.getConnection()) return;
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => { requestSync(); }, cfg.debounceMs);
}

/** 연결 해제 등: 진행 중 동기화 결과를 버리고 예약 취소 */
export function cancel() {
  gen += 1;
  again = false;
  outcome = null;
  clearTimeout(debounceTimer);
  debounceTimer = null;
  emit({ type: 'status' });
}

let started = false;
/** 앱 시작 시 1회: 자동 동기화 시점 연결 (B-008) */
export function start() {
  if (started) return;
  started = true;
  store.onLocalChange(() => scheduleSync());
  window.addEventListener('online', () => { requestSync(); });
  window.addEventListener('offline', () => emit({ type: 'status' }));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (Date.now() - lastStartAt < cfg.throttleMs) return;
    requestSync();
  });
  requestSync();
}
