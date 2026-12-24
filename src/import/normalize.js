// 불러오기 공용 순수 함수: 텍스트 정리, 금액·날짜 해석, 가맹점 정규화, importKey.
// DOM·저장소에 의존하지 않는다(jsc 로 테스트).
import { isValidDate, MAX_AMOUNT } from '../model.js';

const pad2 = (n) => String(n).padStart(2, '0');

/** 붙여넣은 텍스트 정리: 줄바꿈 통일, 전각 숫자·기호 → 반각, NBSP·제로폭 문자 제거 */
export function cleanText(text) {
  return String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\uFF10-\uFF19]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
    .replace(/[\uFF0C]/g, ',')
    .replace(/[\uFF0B]/g, '+')
    .replace(/[\uFF0D\u2212\u2012\u2013\u2014]/g, '-')
    .replace(/[\uFF04]/g, '$')
    .replace(/[\u00A0\u3000]/g, ' ')
    .replace(/[\u200B-\u200D\uFEFF]/g, '');
}

/** 숫자 문자열('12,000') → 정수. 범위를 벗어나거나 형식이 틀리면 null */
export function toAmount(digits) {
  const s = String(digits ?? '').replace(/,/g, '');
  if (!/^\d{1,10}$/.test(s)) return null;
  const n = Number(s);
  return n >= 1 && n <= MAX_AMOUNT ? n : null;
}

/** 외화 표시가 있는지 ($, USD, 해외 등) */
export function hasForeign(text) {
  return /\$|USD|US\$|EUR|JPY|달러|해외/i.test(String(text));
}

/** 가맹점 정규화: 괄호 내용·㈜·(주)·공백·특수문자 제거, 영문 소문자 */
export function normalizeMerchant(s) {
  return String(s ?? '')
    .replace(/\([^)]*\)|\[[^\]]*\]|（[^）]*）/g, '')
    .replace(/㈜/g, '')
    .toLowerCase()
    .replace(/[^0-9a-z\uAC00-\uD7A3\u3131-\u318E]/g, '');
}

const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g;

/** 이름 한 줄로 정리: 탭·줄바꿈 등 제어 문자 → 공백, 앞뒤 공백 제거 */
export function cleanName(s) {
  return String(s ?? '').replace(CONTROL, ' ').trim();
}

/**
 * 같은 가게인지 가리는 키 (B-042, data-schema §6.5). 전각/반각·대소문자·공백·법인 표기 차이만 무시한다.
 * normalizeMerchant 와 달리 괄호 안 글자와 기호를 남긴다: '가상페이(분식)' ≠ '가상페이(꽃집)'. 글자나 숫자가 없으면 ''.
 */
export function renameKey(s) {
  let k = cleanName(s);
  for (let prev = null; k !== prev;) { // 법인 표기를 떼고 남은 글자가 다시 법인 표기가 되는 경우까지 정리 → renameKey(k) === k
    prev = k;
    k = k.normalize('NFKC').toLowerCase().replace(/\s+/g, '').replace(/\((?:주|유|유한|합|사|재)\)|주식회사|유한회사/g, '');
  }
  return /[\p{L}\p{N}]/u.test(k) ? k : '';
}

/** 거래 importKey: 'YYYY-MM-DD|금액|정규화가맹점' (data-schema §2) */
export function makeImportKey(date, amount, merchant) {
  return `${date}|${amount}|${normalizeMerchant(merchant)}`;
}

/** 'YYYY-MM-DD' 두 날짜의 일수 차이(절댓값) */
export function dayDiff(a, b) {
  const p = (s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round(Math.abs(p(a) - p(b)) / 86400000);
}

/** 'YYYY-MM-DD' 에 n 일 더하기 (로컬 달력 기준) */
export function addDays(date, n) {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

export function ymd(y, m, d) {
  const s = `${y}-${pad2(m)}-${pad2(d)}`;
  return isValidDate(s) ? s : null;
}

/**
 * 연도 없는 월·일 → 날짜. 올해로 보되 (오늘 + 1일)보다 미래면 작년으로 본다. today = 'YYYY-MM-DD'(로컬).
 * 예) 오늘 2026-12-20: '01/03' → 2026-01-03(과거라 올해), '12/21' → 2026-12-21(+1일 이내 허용)
 *     오늘 2027-01-02: '12/30' → 2027-12-30 은 미래 → 2026-12-30
 * 2/29 처럼 올해 없는 날은 작년에도 확인하고, 둘 다 없으면 null.
 */
export function resolveMonthDay(month, day, today) {
  const y = Number(today.slice(0, 4));
  const limit = addDays(today, 1);
  const cur = ymd(y, month, day);
  if (cur && cur <= limit) return cur;
  return ymd(y - 1, month, day);
}

/** 연도 포함 날짜(2자리 연도는 2000년대) */
export function resolveFullDate(year, month, day) {
  const yy = Number(year);
  return ymd(yy < 100 ? 2000 + yy : yy, month, day);
}

/** 날짜가 (오늘 + 1일)보다 미래인지 */
export function isFutureDate(date, today) {
  return date > addDays(today, 1);
}
