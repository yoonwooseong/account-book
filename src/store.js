// 로컬 저장소 (localStorage). UI 는 localStorage 를 직접 만지지 않고 이 모듈만 사용한다.
// Sprint 2 에서 sync 모듈이 이 모듈의 읽기/쓰기·merge 함수를 재사용한다.
import { SCHEMA_VERSION } from './version.js';
import { createDefaultSettings, DEFAULT_MEMBERS } from './categories.js';
import {
  MEMBERS, DEVICE_USERS, MEMBER_NAME_MAX, charCount,
  isValidMonth, monthOf, nowIso, validateTransaction, compareForStorage, mergeTransactions,
} from './model.js';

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

function quarantine(key, raw) {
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
  return out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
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
 * 반환 { created, readOnly, error, corrupt } — corrupt: 격리된 손상 데이터 수
 */
export function init() {
  let created = false;
  let error = null;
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
  readOnly = false;
  if (Number(settings.schemaVersion) > SCHEMA_VERSION) readOnly = true;
  for (const ym of listMonths()) {
    const f = readJson(TX_PREFIX + ym);
    if (f && Number(f.schemaVersion) > SCHEMA_VERSION) readOnly = true;
  }
  return { created, readOnly, error, corrupt: listCorrupt().length };
}

export function isReadOnly() {
  return readOnly;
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
  s.categories = Array.isArray(s.categories) ? s.categories : [];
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
  writeBatch([[KEY_SETTINGS, s]]);
  return s;
}

// ---------- device (기기 전용, 동기화 안 함) ----------

export function getDevice() {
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
  let tx;
  let oldFile = null;

  if (input.id && originalMonth) {
    oldFile = getMonthFile(originalMonth);
    const old = oldFile.transactions.find((t) => t.id === input.id);
    if (!old) throw new StoreError('수정할 거래를 찾지 못했어요. 화면을 새로고침해 주세요.');
    // 알 수 없는 필드는 보존, id/createdAt/createdBy/source/importKey 유지
    tx = { ...old, ...fields, updatedAt: now, updatedBy: me, deleted: false, deletedAt: null };
    if (originalMonth !== ym) {
      oldFile.transactions = oldFile.transactions.map((t) => (
        t.id === old.id ? { ...t, deleted: true, deletedAt: now, updatedAt: now, updatedBy: me } : t
      ));
      entries.push([TX_PREFIX + originalMonth, finalizeFile(oldFile)]);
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
  writeBatch(entries);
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
  writeBatch([[TX_PREFIX + ym, finalizeFile(file)]]);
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
    const s = obj.settings;
    if (!isPlainObject(s) || !isPlainObject(s.members) || !Array.isArray(s.categories)) throw bad('settings');
    if (Number(s.schemaVersion) > SCHEMA_VERSION) throw new StoreError('더 새로운 버전 앱에서 만든 백업이에요. 앱을 새로고침(업데이트)한 뒤 다시 시도하세요.');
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
  let added = 0;
  let updated = 0;
  for (const [ym, incoming] of Object.entries(parsed.months)) {
    const file = getMonthFile(ym);
    const res = mergeTransactions(file.transactions, incoming);
    if (res.added + res.updated > 0) {
      file.transactions = res.transactions;
      file.month = ym;
      entries.push([TX_PREFIX + ym, finalizeFile(file)]);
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
      entries.push([KEY_SETTINGS, { ...parsed.settings, schemaVersion: SCHEMA_VERSION }]);
      settingsUpdated = true;
    }
  }
  if (entries.length) writeBatch(entries);
  return { added, updated, settingsUpdated };
}
