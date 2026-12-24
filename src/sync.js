// GitHub 동기화 (B-008 ~ B-010).
// 1) 루트·transactions 목록으로 원격 sha 확인 → 2) 로컬 sha 와 다른 파일만 GET → 검증 → merge
// 3) dirty 파일을 하나씩(직렬) PUT. 409 / 422(sha) → 재GET → merge → 재PUT (최대 3회, 0.5s·1s·2s)
// 암호화(Sprint 4): 원격에 vault.json 이 있으면 받을 때 풀고 올릴 때 잠근다. 맞는 키가 없으면(locked) 받지도 올리지도 않는다.
// 토큰은 store.getConnection() → github.createClient 로만 전달되고, 여기서는 출력하지 않는다.
import * as store from './store.js';
import { createClient, testConnection, GitHubError, MSG } from './github.js';
import { monthOf, nowIso, validateTransaction, validateSettings } from './model.js';
import { SCHEMA_VERSION } from './version.js';
import * as vault from './vault.js';

export const VERSION_MSG = '새 버전 앱으로 저장된 데이터예요. 앱을 새로고침(업데이트)하세요';
export const SETTINGS_ADOPTED_MSG = '공유 설정(이름·카테고리)을 불러왔어요';
export const VAULT_LOST_MSG = 'GitHub 리포에서 암호화 정보(vault.json)가 사라졌어요. 내역 보호를 위해 동기화를 멈췄어요. GitHub 에서 vault.json 을 되돌려 주세요';
export const VAULT_TAKEN_MSG = '다른 폰에서 먼저 암호화했어요. 방금 만든 코드는 쓸 수 없으니, 그 폰의 결혼기념일과 코드로 잠금을 풀어 주세요';
export const VAULT_WRONG_MSG = '결혼기념일 또는 코드가 맞지 않아요';
const formatMsg = (path) => `원격 파일 형식 오류: ${path}`;
const decryptMsg = (path) => `암호를 풀 수 없는 파일이에요(덮어쓰지 않았어요): ${path}`;

const cfg = {
  fetch: null, // 테스트용 대체 fetch (null 이면 전역 fetch)
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  retryDelays: [500, 1000, 2000],
  debounceMs: 2000,
  throttleMs: 30000,
  timeoutMs: 30000, // GitHub 요청 1건의 시간 제한
  isOnline: () => typeof navigator === 'undefined' || navigator.onLine !== false,
};

/** 테스트용 설정 덮어쓰기 */
export function configure(patch) {
  Object.assign(cfg, patch);
}

// ---------- 상태 / 이벤트 ----------
// state: local(연결 안 됨) | syncing | ok | offline | error | locked(암호화됐는데 맞는 키 없음)
//        | hold(암호화를 쓰던 폰이 평문 리포에 연결됨: 사용자가 고를 때까지 올리지 않음)

let running = null;
let again = false;
let gen = 0; // 연결 해제 시 증가 → 진행 중 동기화 결과를 버린다
let outcome = null; // 마지막 동기화 결과: 'ok' | 'offline' | 'error' | 'locked' | 'hold' | null
let memVault = null; // 이번 연결에서 쓰는 키의 사본: 다른 탭이 기기 저장값을 지워도 되살린다. 연결이 바뀌면 cancel() 이 버린다
let lastStartAt = 0;
let debounceTimer = null;
const listeners = new Set();

/** fn({ type: 'status' | 'remote' | 'notice' | 'vault', message? }). vault = 암호화 상태가 바뀜. 반환: 구독 해제 */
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
  else if (st.vault === 'locked' && outcome !== 'error') state = 'locked';
  else if (!cfg.isOnline()) state = 'offline';
  else state = outcome || (st.lastError ? 'error' : 'ok');
  return { state, vault: st.vault, pending, dirty: st.dirty.length, lastSyncAt: st.lastSyncAt, lastError: st.lastError };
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
class Locked extends Error {}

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

  const client = createClient(conn, { fetch: cfg.fetch || undefined, timeoutMs: cfg.timeoutMs });
  const errors = [];
  const blockedPaths = new Set(); // 형식 오류·상위 버전: merge 도 PUT 도 하지 않음
  let remoteChanged = false;
  let key = null; // 암호화 키(Base64). null 이면 평문 리포
  let unsealed = null; // 키가 있을 때: 아직 암호문으로 확인하지 못한 원격 파일
  /** 오류 처리 중의 상태 기록. 저장 실패가 원래 오류를 가리지 않게 한다 */
  const note = (patch) => { try { store.setSyncMeta(patch); } catch (_) { /* 다음 동기화에서 다시 기록 */ } };

  const handleBad = (path, kind) => {
    blockedPaths.add(path);
    if (kind === 'version') {
      store.markReadOnly();
      if (!errors.includes(VERSION_MSG)) errors.push(VERSION_MSG);
    } else {
      errors.push(kind === 'decrypt' ? decryptMsg(path) : formatMsg(path));
    }
  };

  /** vault.json 을 직접 확인(목록은 늦게 갱신될 수 있음). 없으면 null */
  const fetchVault = async () => {
    const r = await client.getFile(vault.VAULT_PATH);
    alive();
    return r;
  };

  /** 받은 vault.json 이 내 키와 맞는지. 형식 오류·상위 버전이면 던져서 동기화를 멈춘다 */
  const matchesVault = async (r, myKey) => {
    const p = vault.parseVault(r.text);
    if (p.error) throw new store.StoreError(p.error === 'version' ? VERSION_MSG : formatMsg(vault.VAULT_PATH));
    const same = await vault.checkKey(p.vault, myKey);
    alive();
    return same;
  };

  /** 아직 올라가지 않은 새 vault 를 올린다. 이미 누가 만들었으면 내 키가 맞을 때만 이어 간다 */
  const createRemoteVault = async (v, paths) => {
    // vault 만 사라진 암호화 리포에 새 vault 를 얹으면 기존 암호문을 풀 길이 막히므로 먼저 확인
    for (const path of paths) {
      const r = await client.getFile(path);
      alive();
      const env = r && vault.readEnvelope(r.text);
      if (!env) continue;
      const text = env.box ? await vault.decryptFile(v.key, path, env.box) : null;
      alive();
      if (text === null) {
        store.dropVault('lost');
        memVault = null;
        emit({ type: 'notice', message: VAULT_LOST_MSG });
        throw new Locked();
      }
    }
    for (let attempt = 0; ; attempt += 1) {
      try {
        store.ensureVault(v); // 코드가 기기에 남아 있을 때만 vault 를 만든다
        const sha = await client.putFile(vault.VAULT_PATH, v.pending, null, commitMessage(vault.VAULT_PATH));
        alive();
        store.confirmVault(v, sha);
        return;
      } catch (e) {
        if (e instanceof GitHubError && e.kind === 'forbidden') throw new GitHubError('forbidden', e.status, MSG.readonly);
        if (!(e instanceof GitHubError) || !(e.kind === 'conflict' || e.status === 422)) throw e;
        alive();
        const r = await fetchVault();
        if (r) {
          await adoptRemoteVault(v, r);
          return;
        }
        if (attempt >= cfg.retryDelays.length) throw e;
        await cfg.sleep(cfg.retryDelays[attempt]);
        alive();
      }
    }
  };

  const adoptRemoteVault = async (v, r) => {
    if (await matchesVault(r, v.key)) {
      store.confirmVault(v, r.sha);
      return;
    }
    if (v.pending) {
      store.dropVault('taken');
      memVault = null;
      emit({ type: 'notice', message: VAULT_TAKEN_MSG });
    }
    throw new Locked();
  };

  /** 이번 동기화에 쓸 키를 정한다. 반환: 키 | null(평문 리포). 암호화됐는데 맞는 키가 없으면 Locked */
  const resolveKey = async (listed, paths) => {
    let v = store.getVault();
    if (!v && memVault && memVault.repo !== `${conn.owner}/${conn.repo}`) memVault = null; // 다른 탭이 리포를 바꿈
    if (!v && memVault) { // 다른 탭의 옛 값에 지워진 키 되살리기
      store.ensureVault(memVault);
      v = store.getVault();
    }
    memVault = v;
    if (!v) {
      if (listed || store.getSyncState().vault === 'locked' || store.getSyncState().vault === 'on') throw new Locked();
      store.setVaultState('none');
      return null;
    }
    if (!vault.isSupported()) throw new Locked();
    if (listed && !v.pending && v.sha === listed.sha) {
      store.setVaultState('on');
      return v.key;
    }
    const r = await fetchVault();
    if (r) await adoptRemoteVault(v, r);
    else if (v.pending) await createRemoteVault(v, paths);
    else throw new store.StoreError(VAULT_LOST_MSG);
    memVault = store.getVault();
    return v.key;
  };

  /** 평문을 올리기 직전 확인: 그 사이 다른 폰(또는 다른 탭)이 암호화를 시작했으면 올리지 않는다 */
  const assertStillPlain = async () => {
    if (await fetchVault()) throw new Locked();
    if (store.getVault()) throw new Aborted();
  };

  /** 원격 파일을 받아 merge. 반환 { needsPush, sha } | null(원격 없음) | false(검증 실패) */
  const pull = async (path, { firstSettings = false } = {}) => {
    const r = await client.getFile(path);
    alive();
    if (!r) {
      store.markRemoteMissing(path);
      return null;
    }
    let { text } = r;
    const env = vault.readEnvelope(text);
    if (env) {
      if (!key) throw new Locked(); // vault.json 을 못 봤어도 봉투가 있으면 암호화된 리포
      if (env.error) { handleBad(path, env.error); return false; }
      unsealed.delete(path);
      text = await vault.decryptFile(key, path, env.box);
      alive();
      if (text === null) { handleBad(path, 'decrypt'); return false; }
    }
    const reencrypt = !!key && !env;
    if (reencrypt) unsealed.add(path);
    const done = (needsPush) => {
      if (env) store.markEncrypted(path, r.sha);
      else if (reencrypt) store.markNeedsEncryption(path);
      return { needsPush: needsPush || reencrypt, sha: r.sha };
    };
    if (path === store.SETTINGS_PATH) {
      const p = parseRemoteSettings(text);
      if (p.error) { handleBad(path, p.error); return false; }
      const res = store.applyRemoteSettings(p.settings, r.sha, { force: firstSettings });
      if (res.adopted) {
        remoteChanged = true;
        if (firstSettings) emit({ type: 'notice', message: SETTINGS_ADOPTED_MSG });
      }
      return done(res.needsPush);
    }
    const ym = store.monthOfPath(path);
    const p = parseRemoteMonth(text, ym);
    if (p.error) { handleBad(path, p.error); return false; }
    const res = store.applyRemoteMonth(ym, p.file, r.sha);
    if (res.changed) remoteChanged = true;
    return done(res.needsPush);
  };

  /** dirty 파일 1개 PUT (충돌 시 재병합 후 재시도) */
  const push = async (path) => {
    let sha = store.getSyncState().sha[path] || null;
    for (let attempt = 0; ; attempt += 1) {
      const ym = store.monthOfPath(path);
      const text = path === store.SETTINGS_PATH ? store.serializeSettings() : store.serializeMonth(ym);
      try {
        if (!key) await assertStillPlain();
        const body = key ? await vault.encryptFile(key, path, text) : text;
        alive();
        if (key) store.ensureVault(memVault); // 열 수 있는 키가 기기에 남아 있을 때만 암호문을 올린다
        const newSha = await client.putFile(path, body, sha, commitMessage(path));
        alive();
        if (key) unsealed.delete(path);
        store.markPushed(path, newSha, text, { encrypted: !!key }); // 비교는 평문 기준
        return;
      } catch (e) {
        if (e instanceof Aborted || e instanceof Locked) throw e;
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

    // 1-1. 암호화 여부와 키. 여기서 Locked 면 아래 pull·push 를 모두 건너뛴다
    key = await resolveKey(
      root.find((x) => x.path === vault.VAULT_PATH),
      [...(settingsEntry ? [store.SETTINGS_PATH] : []), ...remoteTx.map((x) => x.path)],
    );
    // 키가 있으면, 암호문으로 확인한 sha 가 아닌 파일은 내용이 같아도 다시 받아 평문이면 암호문으로 옮긴다
    const isStale = (state, f) => state.sha[f.path] !== f.sha || (!!key && state.enc[f.path] !== f.sha);

    if (key) unsealed = new Set([settingsEntry, ...remoteTx].filter((f) => f && store.getSyncState().enc[f.path] !== f.sha).map((f) => f.path));

    // 2. pull — settings (첫 연결이면 원격 우선)
    let st = store.getSyncState();
    const firstSettings = !st.sha[store.SETTINGS_PATH];
    if (!settingsEntry) {
      store.markRemoteMissing(store.SETTINGS_PATH);
    } else if (firstSettings || isStale(st, settingsEntry)) {
      await pull(store.SETTINGS_PATH, { firstSettings });
    }

    // 2. pull — 바뀐 달만
    st = store.getSyncState();
    const remotePaths = new Set(remoteTx.map((x) => x.path));
    for (const f of remoteTx) {
      if (store.isReadOnly()) break;
      if (isStale(st, f)) await pull(f.path);
    }
    for (const path of Object.keys(st.sha)) {
      if (store.monthOfPath(path) && !remotePaths.has(path)) store.markRemoteMissing(path);
    }

    // 3. push — 직렬
    const hold = !key && store.getSyncState().holdPlain;
    if (!store.isReadOnly() && !hold) {
      const dirty = store.getSyncState().dirty.slice();
      // settings 를 먼저: 옛 앱(0.4.x)은 settings.json 이 상위 버전이면 바로 멈춘다 → 평문을 더 올리지 않음
      if (key) dirty.sort((a, b) => (b === store.SETTINGS_PATH) - (a === store.SETTINGS_PATH));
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

    if (key) store.ensureVault(memVault);

    if (errors.length) {
      outcome = 'error';
      store.setSyncMeta({ lastError: errors.join(' / ') });
    } else if (hold && store.getSyncState().dirty.length) {
      outcome = 'hold';
      store.setSyncMeta({ lastError: null });
    } else {
      outcome = 'ok';
      store.setSyncMeta({ lastSyncAt: nowIso(), lastError: null });
    }
  } catch (e) {
    if (e instanceof Aborted) return;
    if (e instanceof Locked) {
      outcome = 'locked';
      try {
        store.setVaultState('locked');
        store.setSyncMeta({ lastError: null });
      } catch (_) { /* 저장 실패해도 다음 동기화에서 다시 판정 */ }
      return;
    }
    if (e instanceof GitHubError) {
      console.info('[sync] 실패', e.kind, e.status); // 메시지·헤더·토큰 없음
      if (e.kind === 'network') {
        outcome = 'offline';
        note({ lastError: e.message });
      } else {
        outcome = 'error';
        note({ lastError: e.message });
      }
    } else if (e instanceof store.StoreError) {
      outcome = 'error';
      note({ lastError: e.message });
    } else {
      console.error('[sync] 예상하지 못한 오류', e && e.name);
      outcome = 'error';
      note({ lastError: '동기화 중 알 수 없는 오류가 발생했어요' });
    }
  } finally {
    if (unsealed && myGen === gen) {
      try { store.setPlainLeft([...unsealed].sort()); } catch (_) { /* 확인되지 않은 상태로 남는다 */ }
    }
    if (remoteChanged && myGen === gen) emit({ type: 'remote' });
  }
}

// ---------- 암호화 켜기 · 잠금 풀기 (설정 화면에서 호출) ----------

const sameConn = (a, b) => !!a && !!b && a.owner === b.owner && a.repo === b.repo && a.branch === b.branch;

/** 첫 폰: 새 코드로 암호화 시작. 키를 기기에 먼저 저장한 뒤 vault.json → 내역 순서로 올린다. 실패하면 StoreError */
export async function startVault(date, code) {
  const conn = store.getConnection();
  const made = await vault.createVault(date, code);
  if (!sameConn(conn, store.getConnection()) || store.getVault() || store.getSyncState().vault !== 'none') {
    throw new store.StoreError('그 사이 동기화 상태가 바뀌었어요. 화면을 확인하고 다시 시도해 주세요.');
  }
  cancel(); // 평문으로 진행 중인 동기화를 멈춘다
  store.setVault({ date, code, key: made.key, pending: made.text });
  memVault = store.getVault();
  await requestSync();
}

/** 둘째 폰: 날짜·코드로 잠금 풀기. 반환: null(성공) | 오류 문구 */
export async function unlockVault(date, codeInput) {
  const conn = store.getConnection();
  const code = vault.normalizeCode(codeInput);
  if (!conn || !code || !vault.isValidDate(date)) return VAULT_WRONG_MSG;
  let r;
  try {
    r = await createClient(conn, { fetch: cfg.fetch || undefined, timeoutMs: cfg.timeoutMs }).getFile(vault.VAULT_PATH);
  } catch (e) {
    return e instanceof GitHubError ? e.message : MSG.other;
  }
  if (!r) return VAULT_LOST_MSG;
  const p = vault.parseVault(r.text);
  if (p.error) return p.error === 'version' ? VERSION_MSG : formatMsg(vault.VAULT_PATH);
  const key = await vault.unlock(p.vault, date, code);
  if (!key) return VAULT_WRONG_MSG;
  if (!sameConn(conn, store.getConnection())) return '그 사이 연결이 바뀌었어요. 다시 시도해 주세요';
  cancel();
  store.setVault({ date, code, key, sha: r.sha });
  memVault = store.getVault();
  requestSync();
  return null;
}

// 새 폰을 쓰는 사람은 토큰·리포를 모른다 → 쉬운 말로, 할 일 하나만 적는다
const RESCAN = '연결된 폰에서 QR 을 다시 띄워 찍어 주세요';
const LINK_MSG = {
  network: '인터넷 연결을 확인하고 연결을 다시 눌러 주세요',
  server: '지금은 연결이 안 돼요. 잠시 뒤 연결을 다시 눌러 주세요',
  ratelimit: '지금은 연결이 안 돼요. 잠시 뒤 연결을 다시 눌러 주세요',
  public: '이 가계부는 누구나 볼 수 있는 상태라 연결하지 않았어요. 연결된 폰을 쓰는 분에게 알려 주세요',
};
/** kind 에 맞는 { error, retake }. 다시 찍어서 나아질 수 있는 오류에만 retake */
const linkError = (kind) => (LINK_MSG[kind] ? { error: LINK_MSG[kind] } : { error: `연결하지 못했어요. ${RESCAN}`, retake: true });

/**
 * 새 폰: QR 에서 읽은 값으로 연결 (B-043). 리포와 결혼기념일을 먼저 확인하고, 모두 맞을 때만 기기에 한 번에 저장한 뒤 동기화를 시작한다.
 * alive(): 사용자가 취소했으면 false. 반환 { readonly } | { error, retake?(QR 을 다시 찍어야 할 수 있음) }. 저장 실패는 StoreError
 */
export async function linkPhone({ conn, code, date, me }, alive) {
  const before = store.getConnection();
  const opts = { fetch: cfg.fetch || undefined, timeoutMs: cfg.timeoutMs };
  const test = await testConnection(conn, opts);
  if (!test.canSave) return linkError(test.kind);
  let r;
  try {
    r = await createClient(conn, opts).getFile(vault.VAULT_PATH);
  } catch (e) {
    return linkError(e instanceof GitHubError ? e.kind : 'other');
  }
  if (!!r !== !!code) return { error: `가계부 설정이 바뀌었어요. ${RESCAN}`, retake: true };
  let found = null;
  if (r) {
    const p = vault.parseVault(r.text);
    if (p.error === 'version') return { error: '이 앱이 옛 버전이에요. 앱을 새로고침(업데이트)해 주세요' };
    if (p.error) return { error: '가계부를 열지 못했어요. 연결된 폰을 쓰는 분에게 알려 주세요' };
    const key = await vault.unlock(p.vault, date, code);
    if (!key) return { error: '결혼기념일이 맞지 않아요. 다시 골라 주세요', retake: true };
    found = { date, code, key, sha: r.sha };
  }
  if (!alive()) return { error: '' };
  const now = store.getConnection();
  if (now ? !sameConn(before, now) : before) return { error: '연결을 다시 눌러 주세요' };
  store.linkDevice({ me, conn, vault: found }); // 실패하면 던진다: 이전 연결과 진행 중인 동기화는 그대로
  cancel(); // 옛 연결로 진행 중인 동기화가 새 연결 상태를 건드리지 않게
  memVault = store.getVault();
  requestSync();
  return { readonly: !!test.warning };
}

let vaultSig = '';
function vaultSignature() {
  const v = store.getVault();
  const s = store.getSyncState();
  // 마무리 중에는 남은 파일 수와 멈춘 이유가 바뀌어도 화면을 갱신한다
  const progress = v && !store.isSealed() ? `${s.plainLeft ? s.plainLeft.length : '?'}|${outcome}|${s.lastError}` : '';
  return `${s.vault}|${!!v}|${!!(v && v.pending)}|${s.codeDropped}|${outcome === 'hold'}|${progress}`;
}
/** 암호화 상태가 바뀌었으면 화면에 알린다 */
function notifyVault() {
  const sig = vaultSignature();
  if (sig === vaultSig) return;
  vaultSig = sig;
  emit({ type: 'vault' });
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
        notifyVault();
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
  memVault = null;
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
  vaultSig = vaultSignature();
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
