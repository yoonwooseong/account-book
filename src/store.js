// 로컬 저장소 (localStorage). UI 는 localStorage 를 직접 만지지 않고 이 모듈만 사용한다.
// Sprint 2 에서 sync 모듈이 이 모듈의 읽기/쓰기·merge 함수를 재사용한다.
import { SCHEMA_VERSION } from './version.js';
import { checkGoal, netOf, newerGoal, readGoal } from './goal.js';
import { createDefaultSettings, withAddedCategories, DEFAULT_MEMBERS } from './categories.js';
import {
  MEMBERS, DEVICE_USERS, MEMBER_NAME_MAX, charCount,
  isValidMonth, monthOf, nowIso, laterThan, validateTransaction, validateSettings, compareForStorage, mergeTransactions,
} from './model.js';
import { upsertRules, mergeRules } from './import/suggest.js';
import { upsertRenames, mergeRenames, originalName, renameTargets, categoryTargets } from './import/rename.js';
import { DEFAULT_GROQ_MODEL, isValidModelId } from './import/groq.js';

const PREFIX = 'ab:v1:';
export const KEY_SETTINGS = `${PREFIX}settings`;
export const KEY_DEVICE = `${PREFIX}device`;
export const TX_PREFIX = `${PREFIX}tx:`;

export class StoreError extends Error {
  constructor(message, cause) {
    super(message);
    this.name = 'StoreError';
    if (cause) this.cause = cause;
  }
}

export const DEFAULT_SETTINGS_AT = '1970-01-01T00:00:00.000Z';

const cache = new Map();
let readOnly = false;

const clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));

// ---------- 저수준 ----------

function rawGet(key) {
  try {
    return localStorage.getItem(key);
  } catch (e) {
    console.warn('[store] 읽기 실패', key, e && e.name);
    return null;
  }
}

// ---------- 손상 데이터 격리 ----------
// JSON 파싱 실패/구조 불일치 데이터는 빈 값으로 덮어쓰지 않는다.
// 원본 문자열을 CORRUPT_PREFIX 키로 옮겨 보관하고(백업에 함께 포함), 옮기지 못하면 원래 키의 쓰기를 막는다.
export const CORRUPT_PREFIX = `${PREFIX}corrupt:`;
const blocked = new Map(); // key -> 원본 문자열 (격리 키로 옮기지 못한 경우)

/** 키별 최소 구조 검사 */
function isValidShape(key, val) {
  if (key.startsWith(TX_PREFIX)) return isPlainObject(val) && Array.isArray(val.transactions);
  return isPlainObject(val); // settings, device
}

// 비밀값(토큰·API 키 등)을 담는 키. 손상돼도 격리·백업·로그 어디에도 원문을 남기지 않는다.
// Sprint 3 이후 device 에 비밀값이 더 들어가도 이 목록으로 일괄 보호된다.
const SECRET_KEYS = new Set([KEY_DEVICE]);
const isSecretKey = (key) => SECRET_KEYS.has(String(key));
/** 격리 키(ab:v1:corrupt:device:…)가 비밀 키에서 나온 것인지 */
function isSecretQuarantineKey(qKey) {
  for (const k of SECRET_KEYS) {
    if (String(qKey).startsWith(`${CORRUPT_PREFIX}${k.slice(PREFIX.length)}:`)) return true;
  }
  return false;
}

/** 비밀 키가 손상됨: 원문을 버리고 기본값으로 다시 시작한다(연결 정보는 다시 입력하면 됨) */
let secretReset = false;
function discardSecret(key) {
  secretReset = true;
  try {
    localStorage.removeItem(key);
  } catch (_) { /* 지우지 못해도 다음 쓰기에서 덮어씀 */ }
  console.warn('[store] 기기 설정이 손상되어 초기화했습니다. 동기화 연결을 다시 설정해 주세요.');
}

/** 로컬 사본이 사라진 경로의 sha 를 지워, 다음 동기화가 원격을 먼저 받아 merge 하게 한다 */
function forgetSha(key) {
  let path = null;
  if (key === KEY_SETTINGS) path = SETTINGS_PATH;
  else if (key.startsWith(TX_PREFIX)) path = txPath(key.slice(TX_PREFIX.length));
  if (!path) return;
  try {
    const d = getDevice();
    if (!isPlainObject(d.sync) || !isPlainObject(d.sync.sha) || !(path in d.sync.sha)) return;
    delete d.sync.sha[path];
    writeBatch([[KEY_DEVICE, d]], { allowReadOnly: true });
  } catch (_) {
    console.warn('[store] 동기화 상태를 갱신하지 못했습니다');
  }
}

function quarantine(key, raw) {
  if (isSecretKey(key)) { discardSecret(key); return; }
  forgetSha(key);
  const detectedAt = nowIso();
  const qKey = `${CORRUPT_PREFIX}${key.slice(PREFIX.length)}:${detectedAt}`;
  try {
    localStorage.setItem(qKey, JSON.stringify({ source: key, detectedAt, raw }));
  } catch (e) {
    blocked.set(key, raw);
    console.warn('[store] 손상된 데이터를 격리하지 못해 이 항목의 저장을 막습니다', key, e && e.name);
    return;
  }
  try {
    localStorage.removeItem(key);
  } catch (_) {
    blocked.set(key, raw);
  }
  console.warn('[store] 손상된 데이터를 격리했습니다', key);
}

function readJson(key) {
  if (cache.has(key)) return cache.get(key);
  const raw = rawGet(key);
  let val = null;
  if (raw != null) {
    let ok = false;
    try {
      val = JSON.parse(raw);
      ok = isValidShape(key, val);
    } catch (e) {
      ok = false;
    }
    if (!ok) {
      quarantine(key, raw);
      val = null;
    }
  }
  cache.set(key, val);
  return val;
}

/** 격리된 손상 데이터 목록 [{ key, source, detectedAt, raw }] */
export function listCorrupt() {
  const out = [];
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(CORRUPT_PREFIX)) continue;
      if (isSecretQuarantineKey(k)) continue; // 이중 방어: 비밀 키 출처는 절대 내보내지 않음
      const v = rawGet(k);
      let item = null;
      try { item = JSON.parse(v); } catch (_) { item = null; }
      if (isPlainObject(item) && typeof item.raw === 'string') {
        out.push({ key: k, source: String(item.source || ''), detectedAt: String(item.detectedAt || ''), raw: item.raw });
      } else {
        out.push({ key: k, source: '', detectedAt: '', raw: String(v) });
      }
    }
  } catch (e) {
    console.warn('[store] 격리 목록 읽기 실패', e && e.name);
  }
  for (const [k, raw] of blocked) out.push({ key: k, source: k, detectedAt: '', raw });
  return out.filter((x) => !isSecretKey(x.source) && !isSecretKey(x.key)).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

function isQuotaError(e) {
  return !!e && (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e.code === 22 || e.code === 1014);
}

/** 여러 키를 한 번에 쓰고, 하나라도 실패하면 이전 값으로 되돌린다 */
function writeBatch(entries, { allowReadOnly = false } = {}) {
  if (readOnly && !allowReadOnly) {
    throw new StoreError('새 버전 앱에서 저장한 데이터가 있어요. 앱을 새로고침(업데이트)한 뒤 다시 시도하세요.');
  }
  if (entries.some(([k]) => blocked.has(k))) {
    throw new StoreError('손상된 데이터가 있어 이 항목은 저장할 수 없어요. 설정에서 백업을 내보낸 뒤 문의해 주세요.');
  }
  const backup = entries.map(([k]) => [k, rawGet(k)]);
  try {
    for (const [k, v] of entries) localStorage.setItem(k, JSON.stringify(v));
  } catch (e) {
    for (const [k, prev] of backup) {
      try {
        if (prev == null) localStorage.removeItem(k);
        else localStorage.setItem(k, prev);
      } catch (_) { /* 복구 실패는 무시 */ }
      cache.delete(k);
    }
    throw new StoreError(
      isQuotaError(e)
        ? '저장 공간이 부족해 저장하지 못했어요. 설정에서 백업을 내보낸 뒤 공간을 확보해 주세요.'
        : '이 기기에 저장하지 못했어요. 브라우저의 개인정보 보호(비공개) 모드인지 확인해 주세요.',
      e,
    );
  }
  for (const [k, v] of entries) cache.set(k, clone(v));
}

function uuid() {
  if (globalThis.crypto && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// ---------- 초기화 ----------

/**
 * 앱 시작 시 1회. settings 가 없으면 기본값 생성.
 * 반환 { created, readOnly, error, corrupt, deviceReset } — corrupt: 격리된 손상 데이터 수,
 * deviceReset: 기기 설정(비밀값 포함)이 손상돼 기본값으로 초기화됨
 */
/** 이전 버전이 남긴 비밀 키 격리본을 지운다 */
function purgeSecretQuarantine() {
  try {
    const del = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && isSecretQuarantineKey(k)) del.push(k);
    }
    for (const k of del) localStorage.removeItem(k);
  } catch (_) { /* 무시 */ }
}

export function init() {
  let created = false;
  let error = null;
  purgeSecretQuarantine();
  readJson(KEY_DEVICE); // 손상 여부를 먼저 판정(비밀 키는 격리 없이 초기화)
  let settings = readJson(KEY_SETTINGS);
  if (!settings || typeof settings !== 'object') {
    // 기본값은 updatedAt 을 epoch 로 둔다 → 백업/원격의 실제 설정이 LWW 에서 항상 이김
    settings = createDefaultSettings(DEFAULT_SETTINGS_AT);
    created = true;
    try {
      writeBatch([[KEY_SETTINGS, settings]]);
    } catch (e) {
      error = e;
      cache.set(KEY_SETTINGS, settings); // 저장 실패해도 이번 세션은 메모리로 동작
    }
  }
  for (const ym of listMonths()) readJson(TX_PREFIX + ym); // 손상된 달을 시작 시 격리 + sha 제거
  recheckReadOnly();
  return { created, readOnly, error, corrupt: listCorrupt().length, deviceReset: secretReset };
}

export function isReadOnly() {
  return readOnly;
}

/** 로컬 데이터 기준으로 readOnly 재판단 (시작·다른 탭 변경 시). 반환: readOnly */
export function recheckReadOnly() {
  let ro = false;
  const settings = readJson(KEY_SETTINGS);
  if (settings && Number(settings.schemaVersion) > SCHEMA_VERSION) ro = true;
  for (const ym of listMonths()) {
    const f = readJson(TX_PREFIX + ym);
    if (f && Number(f.schemaVersion) > SCHEMA_VERSION) ro = true;
  }
  readOnly = ro || remoteReadOnly;
  return readOnly;
}

let remoteReadOnly = false;
/** 동기화 중 상위 schemaVersion 원격 파일을 만났을 때 (B-008). 이번 세션 동안 저장 중단 */
export function markReadOnly() {
  remoteReadOnly = true;
  readOnly = true;
}

// ---------- 로컬 변경 알림 (동기화 디바운스용) ----------
const localListeners = new Set();
/** 사용자 조작으로 거래·설정이 저장될 때마다 호출. 반환: 구독 해제 함수 */
export function onLocalChange(fn) {
  localListeners.add(fn);
  return () => localListeners.delete(fn);
}
function emitLocal() {
  for (const fn of localListeners) {
    try { fn(); } catch (e) { console.warn('[store] 변경 알림 처리 실패', e && e.name); }
  }
}

/** 다른 탭에서 저장소가 바뀌었을 때 캐시 비우기 */
export function invalidate() {
  cache.clear();
  blocked.clear(); // 다시 읽을 때 재검사·재격리

}

// ---------- settings ----------

export function getSettings() {
  const s = clone(readJson(KEY_SETTINGS)) || createDefaultSettings(DEFAULT_SETTINGS_AT);
  s.members = s.members || {};
  for (const m of MEMBERS) {
    s.members[m] = { ...DEFAULT_MEMBERS[m], ...(s.members[m] || {}) };
  }
  s.categories = withAddedCategories(Array.isArray(s.categories) ? s.categories : []);
  return s;
}

/** 표시 이름 변경. names = { husband, wife, joint } (일부만 가능) */
export function updateMemberNames(names) {
  const s = getSettings();
  for (const [m, name] of Object.entries(names)) {
    if (!MEMBERS.includes(m)) continue;
    const v = String(name ?? '').trim();
    const len = charCount(v); // 이모지 등은 1자로 센다
    if (len < 1 || len > MEMBER_NAME_MAX) {
      throw new StoreError(`이름은 1~${MEMBER_NAME_MAX}자로 입력해 주세요.`);
    }
    s.members[m].name = v;
  }
  s.updatedAt = nowIso();
  writeBatch([[KEY_SETTINGS, s], dirtyEntry([[SETTINGS_PATH, [SETTINGS_PENDING_ID]]])]);
  emitLocal();
  return s;
}

// ---------- 자산 목표 (B-047, settings.goal) ----------

function writeGoal(make, me) {
  if (!DEVICE_USERS.includes(me)) throw new StoreError('이 기기 사용자를 먼저 선택해 주세요.');
  const s = getSettings();
  const now = nowIso();
  const at = laterThan(s.goal && s.goal.updatedAt, now);
  s.goal = { ...make(s, at), updatedAt: at, updatedBy: me };
  s.updatedAt = now;
  writeBatch([[KEY_SETTINGS, s], dirtyEntry([[SETTINGS_PATH, [SETTINGS_PENDING_ID]]])]);
  emitLocal();
}

/** 목표를 새로 만들거나 일부만 고친다. patch: { name, amount, due, assets, loan, at } */
export function saveGoal(patch, { me } = {}) {
  writeGoal((s, now) => {
    const old = readGoal(s);
    if (!old && !(patch.name && patch.assets)) throw new StoreError('다른 폰에서 목표를 지웠어요. 창을 닫고 새로 정해 주세요.');
    const next = { ...(old ? s.goal : {}), ...patch };
    if (patch.name) next.infoAt = now;
    if (patch.assets) next.assetsAt = now;
    // 목표를 정한 날 바로잡은 금액은 모은 돈이 아니라 시작 금액으로 본다
    // 나중에 넣은 대출로 빚이 더 커졌으면 거기서 다시 시작한다. 갚아도 0% 에 머물지 않게
    const net = netOf(next.assets, next.loan);
    const keep = old && (!patch.assets || (old.start.at !== next.at && net >= Math.min(0, old.start.net)));
    next.start = keep ? old.start : { at: next.at, net };
    const problem = checkGoal(next);
    if (problem) throw new StoreError(problem);
    return next;
  }, me);
}

/** 상대 폰에서 되살아나지 않게 지웠다는 표시를 남긴다 */
export function deleteGoal({ me } = {}) {
  writeGoal(() => ({ deleted: true }), me);
}

/** 10% 단계를 넘었는지 기기에 기억한다. 처음 보는 목표면 기억만 한다. 반환: 새로 넘었는지 */
export function passGoalStep(key, step) {
  const d = getDevice();
  const seen = isPlainObject(d.goalStep) && d.goalStep.key === key ? d.goalStep.step : null;
  if (seen !== null && step <= seen) return false;
  d.goalStep = { key, step };
  try {
    writeBatch([[KEY_DEVICE, d]], { allowReadOnly: true });
  } catch (_) { return false; }
  return seen !== null;
}

// ---------- device (기기 전용, 동기화 안 함) ----------

/**
 * 항상 localStorage 의 최신 값을 읽는다. device 는 통째로 다시 쓰므로, 캐시를 쓰면 다른 탭이 방금 저장한
 * 암호화 키·토큰을 옛 값으로 덮어쓸 수 있다(Sprint 4 리뷰 🟡-1).
 */
export function getDevice() {
  if (!blocked.has(KEY_DEVICE)) cache.delete(KEY_DEVICE);
  const d = clone(readJson(KEY_DEVICE));
  return d && typeof d === 'object' ? d : { me: null };
}

export function setMe(me) {
  if (!DEVICE_USERS.includes(me)) throw new StoreError('이 기기 사용자는 남편 또는 아내만 선택할 수 있어요.');
  const d = getDevice();
  d.me = me;
  writeBatch([[KEY_DEVICE, d]], { allowReadOnly: true });
  return d;
}

// ---------- 거래 ----------

export function listMonths() {
  const out = [];
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith(TX_PREFIX)) {
        const ym = k.slice(TX_PREFIX.length);
        if (isValidMonth(ym)) out.push(ym);
      }
    }
  } catch (e) {
    console.warn('[store] 월 목록 읽기 실패', e && e.name);
  }
  for (const k of cache.keys()) {
    if (k.startsWith(TX_PREFIX) && cache.get(k)) {
      const ym = k.slice(TX_PREFIX.length);
      if (isValidMonth(ym) && !out.includes(ym)) out.push(ym);
    }
  }
  return out.sort();
}

/** 월 파일 (data-schema §3). 없으면 빈 파일 객체 */
export function getMonthFile(ym) {
  const f = clone(readJson(TX_PREFIX + ym));
  if (f && Array.isArray(f.transactions)) return f;
  return { schemaVersion: SCHEMA_VERSION, month: ym, transactions: [] };
}

/** 해당 월 거래 (기본: 툼스톤 제외) */
export function getTransactions(ym, { includeDeleted = false } = {}) {
  const list = getMonthFile(ym).transactions;
  return includeDeleted ? list : list.filter((t) => !t.deleted);
}

/** 전체 월의 거래 (기본: 툼스톤 제외). 최근 항목·카테고리 사용 빈도 계산용 */
export function getAllTransactions({ includeDeleted = false } = {}) {
  const out = [];
  for (const ym of listMonths()) out.push(...getTransactions(ym, { includeDeleted }));
  return out;
}

function finalizeFile(file) {
  file.schemaVersion = SCHEMA_VERSION;
  file.transactions.sort(compareForStorage);
  return file;
}

/** 0.5.0 이하에서 불러온 거래는 이름을 바꾸기 전에 원래 이름을 남긴다 */
function keepOriginal(tx, old) {
  if (!old.importName && old.memo && originalName(old) === old.memo) tx.importName = old.memo;
}

function upsert(list, tx) {
  const i = list.findIndex((t) => t.id === tx.id);
  if (i >= 0) list[i] = tx;
  else list.push(tx);
}

/**
 * 거래 저장(신규/수정).
 * input: { id?, date, type, amount, category, member, memo, fixed }
 * opts: { me, originalMonth } — 수정 시 원래 월. 날짜가 다른 달로 바뀌면 원래 달에 툼스톤을 남긴다.
 * 반환: 저장된 거래
 */
export function saveTransaction(input, { me, originalMonth = null } = {}) {
  if (!DEVICE_USERS.includes(me)) throw new StoreError('이 기기 사용자를 먼저 선택해 주세요.');
  const now = nowIso();
  const ym = monthOf(input.date);
  const fields = {
    date: input.date,
    type: input.type,
    amount: input.amount,
    category: input.category,
    member: input.member,
    memo: String(input.memo ?? '').trim(),
    fixed: !!input.fixed,
  };
  const entries = [];
  const changes = [];
  let tx;
  let oldFile = null;

  if (input.id && originalMonth) {
    oldFile = getMonthFile(originalMonth);
    const old = oldFile.transactions.find((t) => t.id === input.id);
    if (!old) throw new StoreError('수정할 거래를 찾지 못했어요. 화면을 새로고침해 주세요.');
    // 알 수 없는 필드는 보존, id/createdAt/createdBy/source/importKey 유지
    tx = { ...old, ...fields, updatedAt: now, updatedBy: me, deleted: false, deletedAt: null };
    if (tx.memo !== old.memo) keepOriginal(tx, old);
    if (originalMonth !== ym) {
      oldFile.transactions = oldFile.transactions.map((t) => (
        t.id === old.id ? { ...t, deleted: true, deletedAt: now, updatedAt: now, updatedBy: me } : t
      ));
      entries.push([TX_PREFIX + originalMonth, finalizeFile(oldFile)]);
      changes.push([txPath(originalMonth), [old.id]]);
    }
  } else {
    tx = {
      id: uuid(),
      ...fields,
      source: 'manual',
      createdAt: now,
      updatedAt: now,
      createdBy: me,
      updatedBy: me,
      deleted: false,
      deletedAt: null,
      importKey: null,
    };
  }

  const err = validateTransaction(tx);
  if (err) throw new StoreError(err);

  const target = oldFile && originalMonth === ym ? oldFile : getMonthFile(ym);
  upsert(target.transactions, tx);
  target.month = ym;
  entries.push([TX_PREFIX + ym, finalizeFile(target)]);
  changes.push([txPath(ym), [tx.id]]);
  entries.push(dirtyEntry(changes));
  writeBatch(entries);
  emitLocal();
  return clone(tx);
}

/** 삭제 = 툼스톤 (data-schema §4) */
export function deleteTransaction(id, ym, { me } = {}) {
  if (!DEVICE_USERS.includes(me)) throw new StoreError('이 기기 사용자를 먼저 선택해 주세요.');
  const file = getMonthFile(ym);
  const t = file.transactions.find((x) => x.id === id);
  if (!t) throw new StoreError('삭제할 거래를 찾지 못했어요.');
  const now = nowIso();
  Object.assign(t, { deleted: true, deletedAt: now, updatedAt: now, updatedBy: me });
  writeBatch([[TX_PREFIX + ym, finalizeFile(file)], dirtyEntry([[txPath(ym), [id]]])]);
  emitLocal();
}

// ---------- 불러오기 일괄 저장 (B-012) · 카테고리 학습 (B-014) ----------

/**
 * 검토 화면에서 고른 거래를 한 번에 저장한다. 하나라도 검증에 실패하면 아무것도 저장하지 않는다.
 * items: [{ date, type, amount, category, member, memo, fixed, importKey, importName(원래 이름) }]
 * learn: [{ merchant, type, category, exact?, keep? }], renames: [{ original, name }] — 같은 배치로 settings.rules·renames 갱신(updatedAt 갱신 → 동기화로 전파)
 * 반환 { count, byMonth: { 'YYYY-MM': n }, rulesChanged, ids: 저장한 거래 id[] }
 */
export function saveImported(items, learn = [], { me, renames = [] } = {}) {
  if (!DEVICE_USERS.includes(me)) throw new StoreError('이 기기 사용자를 먼저 선택해 주세요.');
  if (!Array.isArray(items) || items.length === 0) throw new StoreError('저장할 거래를 선택해 주세요.');
  const now = nowIso();
  const files = new Map();
  const changes = new Map();
  const byMonth = {};
  for (const it of items) {
    const tx = {
      id: uuid(),
      date: it.date,
      type: it.type,
      amount: it.amount,
      category: it.category,
      member: it.member,
      memo: String(it.memo ?? '').trim().slice(0, 100),
      fixed: !!it.fixed,
      source: 'paste',
      createdAt: now,
      updatedAt: now,
      createdBy: me,
      updatedBy: me,
      deleted: false,
      deletedAt: null,
      importKey: typeof it.importKey === 'string' ? it.importKey : null,
    };
    if (it.importName) tx.importName = String(it.importName);
    const err = validateTransaction(tx);
    if (err) throw new StoreError(`${String(it.date)} ${String(it.memo || '')}: ${err}`);
    const ym = monthOf(tx.date);
    if (!files.has(ym)) { files.set(ym, getMonthFile(ym)); changes.set(ym, []); }
    files.get(ym).transactions.push(tx);
    changes.get(ym).push(tx.id);
    byMonth[ym] = (byMonth[ym] || 0) + 1;
  }
  const entries = [];
  const dirty = [];
  for (const [ym, file] of files) {
    file.month = ym;
    entries.push([TX_PREFIX + ym, finalizeFile(file)]);
    dirty.push([txPath(ym), changes.get(ym)]);
  }
  const rulesChanged = pushRulesEntry(entries, dirty, learn, renames, me, now);
  entries.push(dirtyEntry(dirty));
  writeBatch(entries);
  emitLocal();
  return { count: items.length, byMonth, rulesChanged, ids: [...changes.values()].flat() };
}

function pushRulesEntry(entries, dirty, learn, renames, me, now) {
  if (!learn.length && !renames.length) return false;
  const s = getSettings();
  const rules = upsertRules(s.rules, learn, { me, now });
  const names = upsertRenames(s.renames, renames, { me, now });
  if (!rules && !names) return false;
  if (rules) s.rules = rules;
  if (names) s.renames = names;
  s.updatedAt = now;
  entries.push([KEY_SETTINGS, s]);
  dirty.push([SETTINGS_PATH, [SETTINGS_PENDING_ID]]);
  return true;
}

/** 거래 입력·수정에서 카테고리(learn)와 이름(renames) 규칙 학습. 형식은 saveImported 와 같음. 반환: 바뀌었는지 */
export function learnRules(learn, { me, renames = [] } = {}) {
  if (!DEVICE_USERS.includes(me)) return false;
  const entries = [];
  const dirty = [];
  if (!pushRulesEntry(entries, dirty, learn, renames, me, nowIso())) return false;
  entries.push(dirtyEntry(dirty));
  writeBatch(entries);
  emitLocal();
  return true;
}

// ---------- 거래처 이름 바꾸기 (B-042) ----------

export function deleteRename(from, { me } = {}) {
  return learnRules([], { me, renames: [{ original: from, name: null }] });
}

/** 저장된 거래 중 함께 바꿀 것 Map(거래 → 바꿀 값). renames 는 renameTargets, cats 는 categoryTargets 형식 */
function pastPatches(transactions, { renames = [], cats = [] }, skip) {
  const out = new Map();
  for (const [t, memo] of renameTargets(transactions, renames, skip)) out.set(t, { memo });
  if (!cats.length) return out;
  const all = getSettings().categories;
  const fixedDefault = (id) => !!(all.find((c) => c.id === id) || {}).fixedDefault;
  for (const [t, category] of categoryTargets(transactions, cats, skip)) {
    const patch = { ...out.get(t), category };
    if (!!t.fixed === fixedDefault(t.category)) patch.fixed = fixedDefault(category); // 고정 여부를 따로 고르지 않은 거래
    out.set(t, patch);
  }
  return out;
}

/** 이름·카테고리를 함께 바꿀 수 있는 지난 내역 건수. skip = 제외할 거래 id */
export function previewPast(what, skip = []) {
  return pastPatches(getAllTransactions(), what, skip).size;
}

/** 지난 내역의 이름·카테고리를 한 번에 바꾼다. 여러 달이어도 한 배치라 실패하면 모두 그대로다. 반환: 바꾼 건수 */
export function changePast(what, { me, skip = [] } = {}) {
  if (!DEVICE_USERS.includes(me)) throw new StoreError('이 기기 사용자를 먼저 선택해 주세요.');
  const entries = [];
  const dirty = [];
  let count = 0;
  for (const ym of listMonths()) {
    const file = getMonthFile(ym);
    const targets = pastPatches(file.transactions, what, skip);
    if (!targets.size) continue;
    for (const [t, patch] of targets) {
      if ('memo' in patch) keepOriginal(t, t);
      // 지금 시각 대신 이전 값 + 1ms: 옛 사본은 이기고, 상대 폰이 따로 고치거나 지운 내용에는 진다
      Object.assign(t, patch, { updatedAt: laterThan(t.updatedAt, t.updatedAt), updatedBy: me });
    }
    entries.push([TX_PREFIX + ym, finalizeFile(file)]);
    dirty.push([txPath(ym), [...targets.keys()].map((t) => t.id)]);
    count += targets.size;
  }
  if (!count) return 0;
  entries.push(dirtyEntry(dirty));
  writeBatch(entries);
  emitLocal();
  return count;
}

/** 카테고리를 고칠 때 이름이 같은 내역도 따라가게 할지 (이 기기 설정, 기본 켬) */
export function getFollowCategory() {
  return getDevice().followCategory !== false;
}

export function setFollowCategory(on) {
  const d = getDevice();
  d.followCategory = !!on;
  writeBatch([[KEY_DEVICE, d]], { allowReadOnly: true });
}

// ---------- AI 사진 인식 설정 (B-030, device.ai · 기기 전용 비밀값) ----------
// device 는 SECRET_KEYS 라 API 키도 백업·격리·로그·데이터 리포에 들어가지 않는다.

export const AI_MODELS = ['claude-haiku-5-5', 'claude-sonnet-5-5'];
export const AI_MODES = ['auto', 'groq', 'claude', 'local']; // Sprint 3.5 B-036
const OCR_ENGINES = ['paddle', 'tesseract'];

function normGroq(g) {
  const o = isPlainObject(g) ? g : {};
  return {
    apiKey: typeof o.apiKey === 'string' ? o.apiKey : '',
    model: isValidModelId(o.model) ? o.model : DEFAULT_GROQ_MODEL,
    consentAt: typeof o.consentAt === 'string' ? o.consentAt : null,
  };
}

function normLocal(l) {
  const o = isPlainObject(l) ? l : {};
  return {
    engine: OCR_ENGINES.includes(o.engine) ? o.engine : null,
    downloadedAt: typeof o.downloadedAt === 'string' ? o.downloadedAt : null,
    bytes: Number.isInteger(o.bytes) && o.bytes >= 0 ? o.bytes : 0,
  };
}

/**
 * { enabled, apiKey, model, consentAt (= Claude, Sprint 3 그대로), mode, groq, local } — 이상한 값은 기본값으로 보정.
 * 알 수 없는 mode 는 'auto'.
 */
export function getAi() {
  const a = getDevice().ai;
  const o = isPlainObject(a) ? a : {};
  return {
    enabled: o.enabled === true,
    apiKey: typeof o.apiKey === 'string' ? o.apiKey : '',
    model: AI_MODELS.includes(o.model) ? o.model : AI_MODELS[0],
    consentAt: typeof o.consentAt === 'string' ? o.consentAt : null,
    mode: AI_MODES.includes(o.mode) ? o.mode : 'auto',
    groq: normGroq(o.groq),
    local: normLocal(o.local),
  };
}

/**
 * patch: { enabled?, apiKey?, model?, consentAt?, mode?, groq?: {…부분}, local?: {…부분} }.
 * apiKey: '' 이면 삭제(Claude), groq.apiKey: '' 이면 Groq 키 삭제.
 */
export function setAi(patch) {
  const d = getDevice();
  const cur = getAi();
  const next = { ...cur, ...patch };
  next.groq = normGroq({ ...cur.groq, ...(isPlainObject(patch.groq) ? patch.groq : {}) });
  next.local = normLocal({ ...cur.local, ...(isPlainObject(patch.local) ? patch.local : {}) });
  if (!AI_MODELS.includes(next.model)) next.model = AI_MODELS[0];
  if (!AI_MODES.includes(next.mode)) next.mode = 'auto';
  if (!next.apiKey) delete next.apiKey;
  if (!next.groq.apiKey) delete next.groq.apiKey;
  d.ai = next;
  writeBatch([[KEY_DEVICE, d]], { allowReadOnly: true });
  return getAi();
}

/** Claude 키 삭제 + 끄기 (동의 기록은 남김) */
export function clearAiKey() {
  return setAi({ apiKey: '', enabled: false });
}

/** Groq 키 삭제 (동의 기록은 남김) */
export function clearGroqKey() {
  return setAi({ groq: { apiKey: '' } });
}

// ---------- 백업 (data-schema §9) ----------

export function exportBackup() {
  const months = {};
  for (const ym of listMonths()) {
    const f = readJson(TX_PREFIX + ym);
    if (f && !blocked.has(TX_PREFIX + ym)) months[ym] = getMonthFile(ym);
  }
  const backup = {
    schemaVersion: SCHEMA_VERSION,
    exportedAt: nowIso(),
    settings: getSettings(),
    months,
  };
  // 손상 데이터 원본(복구용). 가져오기 시에는 무시한다.
  const corrupt = listCorrupt().map(({ source, detectedAt, raw }) => ({ source, detectedAt, raw }));
  if (corrupt.length) backup.corrupt = corrupt;
  return backup;
}

function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/**
 * 백업 검증. 문제 있으면 StoreError (아무것도 바꾸지 않음).
 * 반환 { settings, months: { ym: tx[] }, count, liveCount }
 */
export function parseBackup(obj) {
  const bad = (msg) => new StoreError(`백업 파일 형식이 올바르지 않아요. (${msg})`);
  if (!isPlainObject(obj)) throw bad('JSON 객체가 아님');
  const ver = obj.schemaVersion;
  if (!Number.isInteger(ver)) throw bad('schemaVersion 없음');
  if (ver > SCHEMA_VERSION) throw new StoreError('더 새로운 버전 앱에서 만든 백업이에요. 앱을 새로고침(업데이트)한 뒤 다시 시도하세요.');
  if (ver < 1) throw bad('schemaVersion 값');
  if (obj.settings != null) {
    // 원격 settings 와 같은 검증 함수 (Sprint 1 리뷰 🟢-2)
    const v = validateSettings(obj.settings);
    if (v && v.code === 'version') throw new StoreError('더 새로운 버전 앱에서 만든 백업이에요. 앱을 새로고침(업데이트)한 뒤 다시 시도하세요.');
    if (v) throw bad(`settings: ${v.message}`);
  }
  if (!isPlainObject(obj.months)) throw bad('months 없음');
  const months = {};
  let count = 0;
  let liveCount = 0;
  for (const [ym, file] of Object.entries(obj.months)) {
    if (!isValidMonth(ym)) throw bad(`월 키 ${ym}`);
    if (!isPlainObject(file) || !Array.isArray(file.transactions)) throw bad(`${ym} 파일`);
    if (Number(file.schemaVersion) > SCHEMA_VERSION) throw new StoreError('더 새로운 버전 앱에서 만든 백업이에요. 앱을 새로고침(업데이트)한 뒤 다시 시도하세요.');
    if (file.month != null && file.month !== ym) throw bad(`${ym} 월 불일치`);
    for (const tx of file.transactions) {
      const err = validateTransaction(tx);
      if (err) throw bad(`${ym}: ${err}`);
      if (monthOf(tx.date) !== ym) throw bad(`${ym}: 다른 달 거래 포함`);
    }
    months[ym] = file.transactions;
    count += file.transactions.length;
    liveCount += file.transactions.filter((t) => !t.deleted).length;
  }
  return { settings: obj.settings ? clone(obj.settings) : null, months, count, liveCount };
}

/**
 * 검증된 백업을 merge (data-schema §5). 덮어쓰기 아님 → 같은 백업을 두 번 가져와도 중복 없음.
 * 반환 { added, updated, settingsUpdated }
 */
export function applyBackup(parsed) {
  const entries = [];
  const changes = [];
  let added = 0;
  let updated = 0;
  for (const [ym, incoming] of Object.entries(parsed.months)) {
    const file = getMonthFile(ym);
    const res = mergeTransactions(file.transactions, incoming);
    if (res.added + res.updated > 0) {
      file.transactions = res.transactions;
      file.month = ym;
      entries.push([TX_PREFIX + ym, finalizeFile(file)]);
      changes.push([txPath(ym), res.changedIds]);
      added += res.added;
      updated += res.updated;
    }
  }
  let settingsUpdated = false;
  if (parsed.settings) {
    const local = readJson(KEY_SETTINGS);
    const incomingAt = String(parsed.settings.updatedAt || '');
    const localAt = String((local && local.updatedAt) || '');
    if (!local || incomingAt > localAt) {
      const next = { ...parsed.settings, schemaVersion: SCHEMA_VERSION };
      const names = mergeRenames(local && local.renames, next.renames); // 지운 규칙이 옛 백업으로 되살아나지 않게
      if (names.length || next.renames) next.renames = names;
      const goal = newerGoal(local && local.goal, next.goal);
      if (goal) next.goal = goal;
      entries.push([KEY_SETTINGS, next]);
      changes.push([SETTINGS_PATH, [SETTINGS_PENDING_ID]]);
      settingsUpdated = true;
    } else {
      const goal = newerGoal(local.goal, parsed.settings.goal);
      if (goal && JSON.stringify(goal) !== JSON.stringify(local.goal)) {
        entries.push([KEY_SETTINGS, { ...local, goal, updatedAt: laterThan(localAt, nowIso()) }]);
        changes.push([SETTINGS_PATH, [SETTINGS_PENDING_ID]]);
        settingsUpdated = true;
      }
    }
  }
  if (entries.length) {
    entries.push(dirtyEntry(changes));
    writeBatch(entries);
    emitLocal();
  }
  return { added, updated, settingsUpdated };
}

// ---------- 동기화 상태 (device.github / device.sync, data-schema §7) ----------
// 원격 경로: settings.json, transactions/YYYY-MM.json (data-schema §1)

export const SETTINGS_PATH = 'settings.json';
const SETTINGS_PENDING_ID = 'settings';
export const txPath = (ym) => `transactions/${ym}.json`;
/** 'transactions/2026-12.json' → '2026-12' (아니면 null) */
export function monthOfPath(path) {
  const m = /^transactions\/(\d{4}-\d{2})\.json$/.exec(String(path));
  return m && isValidMonth(m[1]) ? m[1] : null;
}

// 이 리포의 암호화 상태: 'none'(vault 없음 확인) | 'locked'(암호화됐는데 맞는 키 없음) | 'on'(풀림). null = 아직 모름
const VAULT_STATES = ['none', 'locked', 'on'];

function normSync(sync) {
  const s = isPlainObject(sync) ? sync : {};
  return {
    lastSyncAt: typeof s.lastSyncAt === 'string' ? s.lastSyncAt : null,
    lastError: typeof s.lastError === 'string' ? s.lastError : null,
    sha: isPlainObject(s.sha) ? s.sha : {},
    dirty: Array.isArray(s.dirty) ? s.dirty.filter((p) => typeof p === 'string') : [],
    pending: isPlainObject(s.pending) ? s.pending : {},
    enc: isPlainObject(s.enc) ? s.enc : {},
    vault: VAULT_STATES.includes(s.vault) ? s.vault : null,
    plainLeft: Array.isArray(s.plainLeft) ? s.plainLeft.filter((p) => typeof p === 'string') : null,
    holdPlain: s.holdPlain === true,
    codeDropped: typeof s.codeDropped === 'string' ? s.codeDropped : null,
  };
}

function addDirty(sync, path, ids) {
  if (!sync.dirty.includes(path)) sync.dirty.push(path);
  const cur = Array.isArray(sync.pending[path]) ? sync.pending[path] : [];
  for (const id of ids) if (!cur.includes(id)) cur.push(id);
  sync.pending[path] = cur;
}

function clearDirty(sync, path) {
  sync.dirty = sync.dirty.filter((p) => p !== path);
  delete sync.pending[path];
}

/** device 의 dirty/pending 에 변경을 더한 [KEY_DEVICE, device] 항목 (데이터와 같은 배치로 원자적 저장) */
function dirtyEntry(changes) {
  const d = getDevice();
  const sync = normSync(d.sync);
  for (const [path, ids] of changes) addDirty(sync, path, ids);
  d.sync = sync;
  return [KEY_DEVICE, d];
}

function writeDevice(mutate) {
  const d = getDevice();
  d.sync = normSync(d.sync);
  mutate(d);
  writeBatch([[KEY_DEVICE, d]], { allowReadOnly: true });
  return d;
}

/** 연결 정보 { owner, repo, branch, token } — 하나라도 없으면 null */
export function getConnection() {
  const g = getDevice().github;
  if (!isPlainObject(g) || !g.owner || !g.repo || !g.token) return null;
  return { owner: String(g.owner), repo: String(g.repo), branch: String(g.branch || 'main'), token: String(g.token) };
}

export function getSyncState() {
  return clone(normSync(getDevice().sync));
}

/** 대기 건수 = 마지막 push 이후 바뀐 거래 수 (설정 변경은 1건) */
export function pendingCount() {
  const sync = normSync(getDevice().sync);
  let n = 0;
  for (const path of sync.dirty) {
    const ids = sync.pending[path];
    n += Array.isArray(ids) && ids.length ? ids.length : 0;
  }
  return n;
}

/**
 * 연결 저장. 다른 리포·브랜치로 바꾸거나 처음 연결하면 동기화 상태를 새로 만들고,
 * 이 기기의 모든 달을 dirty 로 표시한다(원격과 merge 후 push — 덮어쓰지 않음).
 */
export function connect(conn) {
  const d = getDevice();
  applyConnection(d, conn);
  writeBatch([[KEY_DEVICE, d]], { allowReadOnly: true });
}

function applyConnection(d, { owner, repo, branch, token }) {
  const prev = isPlainObject(d.github) ? d.github : null;
  const same = prev && prev.owner === owner && prev.repo === repo && (prev.branch || 'main') === branch && prev.token;
  d.github = { owner, repo, branch, token };
  if (!same) {
    const sync = normSync(null);
    for (const ym of listMonths()) {
      const list = getTransactions(ym, { includeDeleted: true });
      if (list.length) addDirty(sync, txPath(ym), list.map((t) => t.id));
    }
    sync.holdPlain = d.vaultUsed === true; // 암호화를 쓰던 폰: 새 리포에 평문을 말없이 올리지 않는다
    d.sync = sync;
    delete d.vault; // 키는 리포마다 다르다
  }
}

/**
 * QR 연결: 사용자·연결·암호화 키를 한 번의 쓰기로 저장한다. 실패하면 StoreError 이고 이전 상태 그대로다.
 * vault: { date, code, key, sha } | null(암호화하지 않은 리포)
 */
export function linkDevice({ me, conn, vault }) {
  if (!DEVICE_USERS.includes(me)) throw new StoreError('이 폰을 쓰는 사람을 골라 주세요.');
  const d = getDevice();
  d.me = me;
  applyConnection(d, conn);
  d.sync = normSync(d.sync);
  if (vault) applyVault(d, conn, vault);
  writeBatch([[KEY_DEVICE, d]], { allowReadOnly: true });
}

/** 연결 해제: github·sync·vault(토큰·암호화 키 포함) 삭제. 로컬 거래·설정은 그대로 */
export function disconnect() {
  const d = getDevice();
  delete d.github;
  delete d.sync;
  delete d.vault;
  writeBatch([[KEY_DEVICE, d]], { allowReadOnly: true });
}

// ---------- 암호화 키 (device.vault, Sprint 4) ----------
// device 는 SECRET_KEYS 라 날짜·코드·키가 백업·격리·로그에 들어가지 않는다. 데이터 리포에도 올리지 않는다.

const repoName = (g) => `${g.owner}/${g.repo}`;

/**
 * 지금 연결된 리포의 { repo, date, code, key, sha, pending } — 없으면 null.
 * sha: 이 키로 확인한 vault.json 의 sha. pending: 아직 올라간 것을 확인하지 못한 vault.json 내용(최초 생성 중)
 */
export function getVault() {
  const { vault: v } = getDevice();
  const conn = getConnection();
  if (!conn || !isPlainObject(v) || v.repo !== repoName(conn) || typeof v.key !== 'string' || !v.key) return null;
  return {
    repo: v.repo,
    date: String(v.date || ''),
    code: String(v.code || ''),
    key: v.key,
    sha: typeof v.sha === 'string' ? v.sha : null,
    pending: typeof v.pending === 'string' ? v.pending : null,
  };
}

function applyVault(d, conn, { date, code, key, sha = null, pending = null }) {
  d.vault = { repo: repoName(conn), date, code, key, sha, pending };
  d.vaultUsed = true;
  d.sync.codeDropped = null;
  d.sync.plainLeft = null;
  if (sha) d.sync.vault = 'on';
}

/** 키 저장. 만들 때는 pending(올릴 내용), 잠금을 풀 때는 sha(확인한 vault.json) 를 함께 준다 */
export function setVault(v) {
  const conn = getConnection();
  if (!conn) throw new StoreError('동기화 연결을 먼저 해 주세요.');
  writeDevice((d) => applyVault(d, conn, v));
  assertSaved(v.key);
}

const KEY_LOST_MSG = '암호화 코드를 이 기기에 저장하지 못해 암호화를 멈췄어요. 코드를 적어 둔 뒤 다시 시도해 주세요';
function assertSaved(key) {
  const now = getVault();
  if (!now || now.key !== key) throw new StoreError(KEY_LOST_MSG);
}

/** d.vault 를 v 로 되돌려도 되는지. 연결이 바뀌었거나 다른 키가 저장돼 있으면 멈춘다 */
function assertRestorable(d, v) {
  if (!isPlainObject(d.github) || repoName(d.github) !== v.repo) throw new StoreError(KEY_LOST_MSG);
  if (isPlainObject(d.vault) && d.vault.key !== v.key) throw new StoreError(KEY_LOST_MSG);
}

/** 쓰고 있는 키가 기기에 남아 있는지 확인하고, 다른 탭이 지웠으면 다시 저장한다. 못 하면 StoreError */
export function ensureVault(v) {
  const now = getVault();
  if (now && now.key === v.key) return;
  writeDevice((d) => {
    assertRestorable(d, v);
    d.vault = { ...v };
    d.vaultUsed = true;
  });
  assertSaved(v.key);
}

/** 원격 vault.json 이 이 키(v)와 맞음을 확인. 기기에 키가 없으면 다시 저장하고, 못 하면 StoreError(내역 암호화 전에 멈춤) */
export function confirmVault(v, sha) {
  writeDevice((d) => {
    assertRestorable(d, v);
    d.vault = { ...v, sha, pending: null };
    d.vaultUsed = true;
    d.sync.vault = 'on';
  });
  assertSaved(v.key);
}

/** 만들던 키 버리기. reason: 'taken'(다른 폰이 먼저 암호화함) | 'lost'(vault 만 사라진 리포). 잠금을 풀 때까지 화면에 안내 */
export function dropVault(reason) {
  writeDevice((d) => {
    delete d.vault;
    d.sync.codeDropped = reason;
  });
}

/** 아직 암호문으로 확인하지 못한 원격 파일 경로 목록 */
export function setPlainLeft(paths) {
  if (JSON.stringify(getSyncState().plainLeft) === JSON.stringify(paths)) return;
  writeDevice((d) => { d.sync.plainLeft = paths; });
}

/** 원격 파일이 전부 암호문임을 확인했는지 */
export function isSealed() {
  const v = getVault();
  const s = getSyncState();
  return !!v && !v.pending && s.vault === 'on' && !!s.plainLeft && s.plainLeft.length === 0;
}

/** 사용자가 암호화 없이 올리기를 직접 고름 */
export function allowPlain() {
  writeDevice((d) => { d.sync.holdPlain = false; });
}

export function setVaultState(state) {
  if (normSync(getDevice().sync).vault === state) return;
  writeDevice((d) => { d.sync.vault = state; });
}

/** 원격이 암호문임을 확인한 sha 기록. 이 값이 목록의 sha 와 다르면 다시 받아 확인한다 */
export function markEncrypted(path, sha) {
  writeDevice((d) => { d.sync.enc[path] = sha; });
}

/** 원격이 아직 평문 → 내용이 같아도 암호문으로 다시 올릴 대상 (대기 건수에는 더하지 않음) */
export function markNeedsEncryption(path) {
  writeDevice((d) => { addDirty(d.sync, path, []); });
}

const VAULT_LATER_MS = 7 * 24 * 60 * 60 * 1000;
export function snoozeVaultOffer() {
  writeDevice((d) => { d.vaultLaterAt = nowIso(); });
}
export function isVaultOfferSnoozed(now = Date.now()) {
  const past = now - Date.parse(getDevice().vaultLaterAt);
  return past >= 0 && past < VAULT_LATER_MS;
}

export function setSyncMeta(patch) {
  writeDevice((d) => {
    if ('lastSyncAt' in patch) d.sync.lastSyncAt = patch.lastSyncAt;
    if ('lastError' in patch) d.sync.lastError = patch.lastError;
  });
}

/** 원격 저장 형식(2칸 들여쓰기, date·createdAt 오름차순). 파일 단위 알 수 없는 필드도 보존 */
export function serializeMonthFile(file, ym) {
  const { schemaVersion, month, transactions, ...rest } = file;
  const out = {
    schemaVersion: SCHEMA_VERSION,
    month: ym,
    ...rest,
    transactions: transactions.slice().sort(compareForStorage),
  };
  return `${JSON.stringify(out, null, 2)}\n`;
}

export function serializeMonth(ym) {
  return serializeMonthFile(getMonthFile(ym), ym);
}

export function serializeSettings() {
  const s = readJson(KEY_SETTINGS) || getSettings();
  return `${JSON.stringify({ ...s, schemaVersion: SCHEMA_VERSION }, null, 2)}\n`;
}

/** local 목록 중 remote 와 내용이 다른(또는 remote 에 없는) id */
function diffIds(localList, remoteList) {
  const rm = new Map(remoteList.map((t) => [t.id, JSON.stringify(t)]));
  return localList.filter((t) => rm.get(t.id) !== JSON.stringify(t)).map((t) => t.id);
}

/**
 * 검증된 원격 월 파일을 로컬과 merge (data-schema §5, 백업 가져오기와 같은 mergeTransactions).
 * sha 를 기록하고, merge 결과가 원격과 같으면 dirty 해제, 다르면 dirty 로 남긴다.
 * 반환 { changed: 로컬 화면에 보이는 데이터가 바뀜, needsPush }
 */
export function applyRemoteMonth(ym, remoteFile, sha) {
  const path = txPath(ym);
  const local = getMonthFile(ym);
  const res = mergeTransactions(local.transactions, remoteFile.transactions);
  const merged = { ...remoteFile, ...local, month: ym, transactions: res.transactions };
  const needsPush = serializeMonthFile(merged, ym) !== serializeMonthFile(remoteFile, ym);
  const d = getDevice();
  d.sync = normSync(d.sync);
  d.sync.sha[path] = sha;
  if (needsPush) {
    const ids = diffIds(res.transactions, remoteFile.transactions);
    clearDirty(d.sync, path);
    addDirty(d.sync, path, ids);
  } else {
    clearDirty(d.sync, path);
  }
  const entries = [[KEY_DEVICE, d]];
  const changed = res.changedIds.length > 0;
  if (changed) entries.unshift([TX_PREFIX + ym, finalizeFile(merged)]);
  writeBatch(entries, { allowReadOnly: !changed });
  return { changed, needsPush };
}

/** 원격에 파일이 없음(목록에 없음/404): sha 를 지우고 로컬에 내용이 있으면 push 대상으로 */
export function markRemoteMissing(path) {
  writeDevice((d) => {
    delete d.sync.sha[path];
    if (path === SETTINGS_PATH) {
      addDirty(d.sync, path, [SETTINGS_PENDING_ID]);
      return;
    }
    const ym = monthOfPath(path);
    const list = ym ? getTransactions(ym, { includeDeleted: true }) : [];
    if (list.length) {
      clearDirty(d.sync, path);
      addDirty(d.sync, path, list.map((t) => t.id));
    }
  });
}

/**
 * PUT 성공. sentText 와 지금 로컬 내용이 같으면 dirty·pending 해제.
 * (전송 중 사용자가 또 고쳤으면 dirty 유지 → 다음 동기화에서 다시 push)
 */
export function markPushed(path, sha, sentText, { encrypted = false } = {}) {
  writeDevice((d) => {
    d.sync.sha[path] = sha;
    if (encrypted) d.sync.enc[path] = sha;
    const ym = monthOfPath(path);
    const now = path === SETTINGS_PATH ? serializeSettings() : serializeMonth(ym);
    if (now === sentText) {
      clearDirty(d.sync, path);
    } else if (ym) {
      let sent = [];
      try { sent = JSON.parse(sentText).transactions || []; } catch (_) { sent = []; }
      clearDirty(d.sync, path);
      addDirty(d.sync, path, diffIds(getTransactions(ym, { includeDeleted: true }), sent));
    }
  });
}

/**
 * 검증된 원격 settings 적용 (파일 단위 LWW, data-schema §6).
 * 단, 학습 규칙(rules)과 거래처 이름(renames)은 어느 쪽을 채택하든 규칙 키 단위로 병합한다(Sprint 3 리뷰 🟡-1). 목표(goal)는 newerGoal 로 합친다.
 * 병합 결과가 원격과 다르면 settings 를 push 대상으로 표시한다.
 * force(이 기기의 첫 연결) 이면 updatedAt 과 상관없이 원격 채택 (Sprint 1 리뷰 🟢-1).
 * 반환 { adopted, needsPush }
 */
export function applyRemoteSettings(remote, sha, { force = false } = {}) {
  const local = readJson(KEY_SETTINGS);
  const localAt = String((local && local.updatedAt) || '');
  const remoteAt = String(remote.updatedAt || '');
  const d = getDevice();
  d.sync = normSync(d.sync);
  d.sync.sha[SETTINGS_PATH] = sha;
  const remoteRules = Array.isArray(remote.rules) ? remote.rules : [];
  const merged = mergeRules(local ? local.rules : [], remoteRules);
  const names = mergeRenames(local && local.renames, remote.renames);
  const namesDiffer = (s) => JSON.stringify(names) !== JSON.stringify(Array.isArray(s.renames) ? s.renames : []);
  const goal = newerGoal(local && local.goal, remote.goal);
  const goalDiffers = (s) => !!goal && JSON.stringify(goal) !== JSON.stringify(s.goal);
  const rulesDiffer = JSON.stringify(merged) !== JSON.stringify(remoteRules) || namesDiffer(remote) || goalDiffers(remote);
  const bump = (at) => { const n = nowIso(); return n > at ? n : at; };
  if (force || !local || remoteAt >= localAt) {
    const next = { ...remote, schemaVersion: SCHEMA_VERSION };
    if (rulesDiffer) {
      next.rules = merged;
      if (namesDiffer(remote)) next.renames = names;
      if (goalDiffers(remote)) next.goal = goal;
      next.updatedAt = bump(remoteAt);
    }
    const same = local && JSON.stringify({ ...local, schemaVersion: SCHEMA_VERSION }) === JSON.stringify(next);
    clearDirty(d.sync, SETTINGS_PATH);
    if (rulesDiffer) addDirty(d.sync, SETTINGS_PATH, [SETTINGS_PENDING_ID]);
    if (same) {
      writeBatch([[KEY_DEVICE, d]], { allowReadOnly: true });
      return { adopted: false, needsPush: rulesDiffer };
    }
    writeBatch([[KEY_SETTINGS, next], [KEY_DEVICE, d]]);
    return { adopted: true, needsPush: rulesDiffer };
  }
  addDirty(d.sync, SETTINGS_PATH, [SETTINGS_PENDING_ID]);
  const localRules = Array.isArray(local.rules) ? local.rules : [];
  if (JSON.stringify(merged) !== JSON.stringify(localRules) || namesDiffer(local) || goalDiffers(local)) {
    const next = { ...local, rules: merged, updatedAt: bump(localAt) };
    if (namesDiffer(local)) next.renames = names;
    if (goalDiffers(local)) next.goal = goal;
    writeBatch([[KEY_SETTINGS, next], [KEY_DEVICE, d]]);
    return { adopted: true, needsPush: true };
  }
  writeBatch([[KEY_DEVICE, d]], { allowReadOnly: true });
  return { adopted: false, needsPush: true };
}
