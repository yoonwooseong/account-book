// 내역 암호화 (Sprint 4, B-039). 순수 로직: DOM·저장소·네트워크를 모른다.
// 키 = PBKDF2-SHA256(`YYYY-MM-DD|코드`, salt) → AES-256-GCM. 봉투마다 새 IV, AAD = 파일 경로.
// 날짜·코드·키는 인자와 반환값으로만 오가고, 여기서 출력하거나 오류 메시지에 넣지 않는다.

export const VAULT_PATH = 'vault.json';
export const ENVELOPE_VERSION = 2; // 봉투·vault.json 의 schemaVersion (안쪽 평문은 SCHEMA_VERSION 1 그대로)
export const KDF_ITERATIONS = 600000;
const MAX_ITERATIONS = 5000000;
const ENC = 'AES-GCM';
const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // 32자 (0·1·I·O 제외)
const CODE_LEN = 16;
const CHECK_TEXT = 'account-book vault check v1';

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** WebCrypto 사용 가능 여부 (https 또는 localhost 에서만 crypto.subtle 이 있다) */
export function isSupported() {
  const c = globalThis.crypto;
  return !!(c && c.subtle && typeof c.getRandomValues === 'function' && typeof TextEncoder === 'function');
}

// ---------- 바이트 ↔ Base64 ----------

function toB64(buf) {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}

/** 형식이 틀리면 null */
function fromB64(text) {
  if (typeof text !== 'string') return null;
  try {
    return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  } catch (_) {
    return null;
  }
}

const randomBytes = (n) => crypto.getRandomValues(new Uint8Array(n));

// ---------- 코드·날짜 ----------

/** 무작위 코드 16자(80비트). 알파벳이 32자라 하위 5비트를 그대로 써도 편향이 없다 */
export function generateCode() {
  return Array.from(randomBytes(CODE_LEN), (b) => CODE_ALPHABET[b & 31]).join('');
}

/** 대소문자·공백·하이픈(자동 변환된 긴 줄표 포함) 무시. 16자 코드가 아니면 null */
export function normalizeCode(input) {
  const s = String(input ?? '').normalize('NFKC').toUpperCase().replace(/[\s\u200B\uFEFF\-\u2010-\u2015\u2212]/g, '');
  return s.length === CODE_LEN && [...s].every((c) => CODE_ALPHABET.includes(c)) ? s : null;
}

/** 'XXXX-XXXX-XXXX-XXXX' */
export function formatCode(code) {
  return String(code).replace(/(.{4})(?=.)/g, '$1-');
}

/** 실제로 있는 YYYY-MM-DD 인지 */
export function isValidDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

// ---------- 키 ----------

const importKey = (keyB64) => crypto.subtle.importKey('raw', fromB64(keyB64), ENC, false, ['encrypt', 'decrypt']);

/** 파생 키(32바이트)를 Base64 로 반환. 기기 저장용이므로 원격에 보내지 않는다 */
async function deriveKey(date, code, saltBytes, iterations) {
  const pass = new TextEncoder().encode(`${date}|${code}`);
  const base = await crypto.subtle.importKey('raw', pass, 'PBKDF2', false, ['deriveBits']);
  return toB64(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: saltBytes, iterations }, base, 256));
}

async function seal(keyB64, path, text) {
  const iv = randomBytes(12);
  const enc = new TextEncoder();
  const data = await crypto.subtle.encrypt({ name: ENC, iv, additionalData: enc.encode(path) }, await importKey(keyB64), enc.encode(text));
  return { iv: toB64(iv), data: toB64(data) };
}

/** 실패(다른 키·변조·다른 경로의 파일)하면 null */
async function open(keyB64, path, box) {
  try {
    const plain = await crypto.subtle.decrypt(
      { name: ENC, iv: fromB64(box.iv), additionalData: new TextEncoder().encode(path) },
      await importKey(keyB64),
      fromB64(box.data),
    );
    return new TextDecoder('utf-8', { fatal: true }).decode(plain);
  } catch (_) {
    return null;
  }
}

/** iv 12바이트, data 는 GCM 태그(16바이트) 이상 */
function isBox(v) {
  if (!isObj(v)) return false;
  const iv = fromB64(v.iv);
  const data = fromB64(v.data);
  return !!iv && iv.length === 12 && !!data && data.length >= 16;
}

const parseJson = (text) => {
  try { return JSON.parse(text); } catch (_) { return null; }
};

// ---------- vault.json ----------

/** 새 vault. 반환 { key, text } — text 는 vault.json 내용(날짜·코드·키 없음) */
export async function createVault(date, code) {
  const salt = randomBytes(16);
  const key = await deriveKey(date, code, salt, KDF_ITERATIONS);
  const vault = {
    schemaVersion: ENVELOPE_VERSION,
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: KDF_ITERATIONS, salt: toB64(salt) },
    check: await seal(key, VAULT_PATH, CHECK_TEXT),
  };
  return { key, text: `${JSON.stringify(vault, null, 2)}\n` };
}

/** 반환 { vault } | { error: 'format' | 'version' } */
export function parseVault(text) {
  const v = typeof text === 'string' ? parseJson(text) : null;
  if (!isObj(v)) return { error: 'format' };
  if (Number(v.schemaVersion) > ENVELOPE_VERSION) return { error: 'version' };
  const k = v.kdf;
  if (v.schemaVersion !== ENVELOPE_VERSION || !isObj(k) || k.name !== 'PBKDF2' || k.hash !== 'SHA-256') return { error: 'format' };
  if (!Number.isInteger(k.iterations) || k.iterations < KDF_ITERATIONS || k.iterations > MAX_ITERATIONS) return { error: 'format' };
  const salt = fromB64(k.salt);
  if (!salt || salt.length !== 16 || !isBox(v.check)) return { error: 'format' };
  return { vault: v };
}

export async function checkKey(vault, key) {
  return (await open(key, VAULT_PATH, vault.check)) === CHECK_TEXT;
}

/** 날짜 + 정규화된 코드로 키를 만들어 확인. 맞으면 키, 틀리면 null */
export async function unlock(vault, date, code) {
  const key = await deriveKey(date, code, fromB64(vault.kdf.salt), vault.kdf.iterations);
  return (await checkKey(vault, key)) ? key : null;
}

// ---------- 봉투 (settings.json, transactions/*.json) ----------

/** 봉투가 아니면 null, 봉투면 { box } | { error: 'format' | 'version' } */
export function readEnvelope(text) {
  const o = typeof text === 'string' ? parseJson(text) : null;
  if (!isObj(o) || !('enc' in o)) return null;
  if (Number(o.schemaVersion) > ENVELOPE_VERSION) return { error: 'version' };
  if (o.schemaVersion !== ENVELOPE_VERSION || o.enc !== ENC || !isBox(o)) return { error: 'format' };
  return { box: { iv: o.iv, data: o.data } };
}

export async function encryptFile(key, path, text) {
  return `${JSON.stringify({ schemaVersion: ENVELOPE_VERSION, enc: ENC, ...(await seal(key, path, text)) })}\n`;
}

/** 실패하면 null */
export function decryptFile(key, path, box) {
  return open(key, path, box);
}
