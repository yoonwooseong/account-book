// B-011 규칙 기반 붙여넣기 파서 (순수 함수).
// parsePaste(text, { today, memberNames }) → { candidates, unparsed }
//   후보 = { date|null, type, amount|null, merchant, kind: 'toss'|'card_list'|'receipt'|'card_sms'|'other', flags: [], raw,
//           time?: 'HH:MM', dated?: true(날짜가 바로 이 행에 적혀 있음 — 윗줄에서 이어받은 날짜가 아님), money?: 외화 금액 글자 }
//   opts.list(여러 화면을 이어 붙일 때만): 후보마다 at(원래 줄 번호들), inRow(날짜가 행 안에 있음), odd(짝이 애매함)를 붙이고,
//           날짜 머리글이 화면 밖인 토스 행도 날짜 빈 후보로 만든다. 인식 못 한 줄은 lost [{ text, at, bare?(금액 없이 이름만 있는 토스 줄) }] 로도 준다
//   unparsed = 어떤 프리셋에도 맞지 않은 원문 줄(버리지 않고 검토 화면 하단에 보여 줌)
// 지원 프리셋(자동 판별, 섞여 있어도 됨): ① 카드 승인 문자 ② 토스 거래내역(라이브 텍스트) ③ 영수증(라이브 텍스트) ④ 카드 앱 이용내역 목록
import {
  cleanText, toAmount, hasForeign, resolveMonthDay, resolveFullDate, isFutureDate, addDays, normalizeMerchant,
} from './normalize.js';

export const MAX_PASTE = 20000;

// ---------- 공통 ----------

const CARD_CO = '(?:신한|삼성|KB국민|KB|국민|현대|롯데|하나|우리|BC|비씨|NH농협|NH|농협)';
const SMS_START_RE = new RegExp(`^(?:\\[Web발신\\]\\s*)?\\[?${CARD_CO}(?:카드)?[^가-힣]{0,14}(?:[가-힣A-Za-z]{0,6}[\\]\\s]*)?(?:해외)?(?:승인|취소)`, 'i');
const WEB_RE = /^\[Web발신\]/i;

/** 카드대금 출금으로 보이는 이름 (토스 목록) */
const CARD_BILL_RE = new RegExp(`${CARD_CO}?카드(?:\\s*(?:대금|결제|결제대금|자동납부|청구|출금))?$|카드\\s*(?:대금|결제)`, 'i');
const SAVING_RE = /적금|청약|증권|투자|연금|IRP|ISA|펀드/i;
const TRANSFER_RE = /내\s*계좌|이체|↔|<->|→|모으기|채우기/;

function flagsFor(c, f) {
  if (!c.flags.includes(f)) c.flags.push(f);
}

function candidate(kind, raw) {
  return { date: null, type: 'expense', amount: null, merchant: '', kind, flags: [], raw };
}

/** '9:05' → '09:05' */
const clock = (s) => s.padStart(5, '0');

function cleanMerchant(s) {
  return String(s ?? '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s·|:,\-]+|[\s·|:,\-]+$/g, '')
    .slice(0, 100);
}

// ---------- ① 카드 승인 문자 ----------

const SKIP_AMOUNT_CTX = /(누적|잔여|한도|포인트|잔액|적립|총액|합계)\s*$/;

function parseSms(lines, today) {
  const raw = lines.join('\n');
  const c = candidate('card_sms', raw);
  const text = lines.join(' ').replace(/\[Web발신\]/gi, ' ').replace(/\s+/g, ' ').trim();
  if (/취소/.test(text)) flagsFor(c, 'cancel');

  // 날짜·시각: MM/DD HH:mm (시각은 선택)
  const dm = /(\d{1,2})\/(\d{1,2})(?:\s*(\d{1,2}):(\d{2}))?/.exec(text);
  if (dm) {
    c.date = resolveMonthDay(Number(dm[1]), Number(dm[2]), today);
    if (c.date) c.dated = true;
    if (dm[3]) c.time = clock(`${dm[3]}:${dm[4]}`);
  }

  // 금액: '원' 이 붙은 숫자 중 누적·잔여한도·포인트 뒤가 아닌 첫 번째
  const amounts = [];
  const re = /(\d{1,3}(?:,\d{3})+|\d+)\s*원/g;
  let m;
  while ((m = re.exec(text))) {
    const before = text.slice(Math.max(0, m.index - 8), m.index);
    if (SKIP_AMOUNT_CTX.test(before)) continue;
    if (dm && m.index >= dm.index && m.index < dm.index + dm[0].length) continue;
    amounts.push({ value: toAmount(m[1]), index: m.index });
  }
  const foreign = hasForeign(text);
  if (foreign) {
    flagsFor(c, 'foreign'); // 원화로 직접 입력해야 저장 가능
  } else if (amounts.length && amounts[0].value != null) {
    c.amount = amounts[0].value;
    // 날짜 앞쪽에 '원' 금액이 2개 이상이면 형식이 애매함
    const beforeDate = dm ? amounts.filter((a) => a.index < dm.index) : amounts;
    if (beforeDate.length > 1) flagsFor(c, 'uncertain');
  }

  // 가맹점: 날짜·시각 뒤 ~ 누적/잔여한도 앞
  let merchant = '';
  if (dm) {
    merchant = text.slice(dm.index + dm[0].length)
      .replace(/\s*(총?누적|잔여\s*한도|잔여|사용\s*가능|한도|포인트|잔액)\s*[\d,]*\s*원?.*$/, '');
    // 날짜 뒤에 금액이 오는 형식(체크카드 등): 금액·일시불·할부 표기는 가맹점에서 뺀다
    merchant = merchant
      .replace(/(\d{1,3}(?:,\d{3})+|\d+)\s*원(\s*\([^)]*\))?/g, ' ')
      .replace(/\(?\s*(일시불|\d+\s*개월)\s*\)?/g, ' ');
  }
  c.merchant = cleanMerchant(merchant);

  if (c.amount == null && !foreign) flagsFor(c, 'uncertain');
  if (!c.date || !c.merchant) flagsFor(c, 'uncertain');
  return c;
}

// ---------- ② 토스 거래내역 ----------

const WD = '(?:\\(?[월화수목금토일](?:요일)?\\)?)';
const TOSS_DATE_RE = new RegExp(`^(?:(\\d{4})년\\s*)?(\\d{1,2})월\\s*(\\d{1,2})일\\s*${WD}?$`);
const TOSS_DATE_DOT_RE = new RegExp(`^(\\d{1,2})\\.(\\d{1,2})\\.?\\s*${WD}?$`);
const SIGNED_RE = /^([+-])\s*(\d{1,3}(?:,\d{3})+|\d+)\s*원$/;
const UNSIGNED_RE = /^(\d{1,3}(?:,\d{3})+|\d+)\s*원$/;
const BALANCE_LABEL_RE = /^(잔액|남은\s*금액)\s*[:：]?\s*(\d{1,3}(?:,\d{3})+|\d+)\s*원$/;
const FOREIGN_AMT_RE = /^[+-]?\s*(?:\$|USD|US\$)\s*[\d.,]+$|^[+-]?\s*[\d.,]+\s*(?:USD|달러)$/i;
const TIME_RE = /^\d{1,2}:\d{2}(?:\s|$|·|\|)/;
const TOSS_NOISE_RE = /^(체크카드|신용카드|자동이체|입금|출금|이체|결제|전체|입출금|거래내역|필터|검색|더보기|이번\s*달|지난\s*달|\d{1,2}월|[▾▼∨⌄>›]+)$/;
// 기기 안 OCR(B-035)은 같은 높이의 글자를 한 줄로 잇는다: '스타벅스 -4,500원'(이름+금액), '체크카드 1,234,560원'(보조 정보+잔액)
const SIGNED_INLINE_RE = /^(.*[가-힣A-Za-z].*?)\s*([+-])\s*(\d{1,3}(?:,\d{3})+|\d+)\s*원$/;
const TRAILING_BALANCE_RE = /^(.*?)\s*(\d{1,3}(?:,\d{3})+|\d+)\s*원$/;

/** OCR 한 줄 '이름 -4,500원' → ['이름', '-4,500원'] (이미 따로 된 줄이면 그대로) */
function splitInlineAmount(line) {
  if (SIGNED_RE.test(line) || FOREIGN_AMT_RE.test(line)) return [line];
  const m = SIGNED_INLINE_RE.exec(line);
  if (!m) return [line];
  const name = m[1].replace(/[\s·|]+$/, '').trim();
  return name ? [name, `${m[2]}${m[3]}원`] : [line];
}

/** '체크카드 1,234,560원'·'· 입금 1,234,560원' 처럼 보조 정보 + 부호 없는 금액 = 잔액 줄 */
function isBalanceTail(line) {
  const m = TRAILING_BALANCE_RE.exec(line);
  if (!m || !m[1]) return false;
  const head = m[1].replace(/^[\s·|]+|[\s·|]+$/g, '');
  return head === '' || TOSS_NOISE_RE.test(head);
}

const isSignedLine = (line) => SIGNED_RE.test(line) || FOREIGN_AMT_RE.test(line) || SIGNED_INLINE_RE.test(line);

function tossDate(line, today) {
  if (line === '오늘') return today;
  if (line === '어제') return addDays(today, -1);
  let m = TOSS_DATE_RE.exec(line);
  if (m) return m[1] ? resolveFullDate(m[1], Number(m[2]), Number(m[3])) : resolveMonthDay(Number(m[2]), Number(m[3]), today);
  m = TOSS_DATE_DOT_RE.exec(line);
  if (m) return resolveMonthDay(Number(m[1]), Number(m[2]), today);
  return null;
}

function isTossDateLine(line) {
  return line === '오늘' || line === '어제' || TOSS_DATE_RE.test(line) || TOSS_DATE_DOT_RE.test(line);
}

/** 토스 한 행의 라벨·구분 (AI 결과의 토스 행에도 같은 규칙을 쓴다) */
export function tossLabel(c, memberNames) {
  const name = c.merchant;
  const norm = normalizeMerchant(name);
  const out = c.type === 'expense';
  if (TRANSFER_RE.test(name) || memberNames.some((n) => { const k = normalizeMerchant(n); return k.length >= 2 && norm.includes(k); })) {
    flagsFor(c, 'transfer');
  } else if (out && CARD_BILL_RE.test(name)) {
    flagsFor(c, 'card_bill');
  }
  if (out && SAVING_RE.test(name)) c.type = 'saving';
}

/**
 * 날짜 헤더 아래 블록: "이름 줄 + 금액 줄(±원) + (선택) 잔액 줄".
 * 라이브 텍스트가 이름 열과 금액 열을 따로 내보내도(이름들 뒤에 금액이 몰림) 순서대로 짝지은다.
 * 부호 없는 금액 줄은 잔액으로 보고 금액으로 쓰지 않는다.
 */
function parseTossBlock(date, lines, memberNames, unparsed) {
  const out = [];
  const names = [];
  const amounts = [];
  let trailing = 0; // 마지막 금액 줄 뒤에 남은 이름 줄 수 (화면 아래에서 잘린 행)
  for (const line of lines.flatMap(splitInlineAmount)) {
    const at = TIME_RE.exec(line);
    // 시각이 금액 바로 아래 줄에 있을 때만 그 행의 시각으로 본다(이름·금액이 따로 몰려 나온 글자에서는 짝을 알 수 없다)
    if (at && trailing === 0 && names.length === amounts.length && amounts.length) amounts[amounts.length - 1].time ||= clock(/\d{1,2}:\d{2}/.exec(line)[0]);
    if (at || TOSS_NOISE_RE.test(line) || BALANCE_LABEL_RE.test(line) || isBalanceTail(line)) continue;
    const s = SIGNED_RE.exec(line);
    if (s) { amounts.push({ sign: s[1], value: toAmount(s[2]), line }); trailing = 0; continue; }
    if (FOREIGN_AMT_RE.test(line)) { amounts.push({ sign: line.trim()[0] === '+' ? '+' : '-', value: null, foreign: true, line }); trailing = 0; continue; }
    if (UNSIGNED_RE.test(line)) continue; // 잔액
    names.push(line);
    trailing += 1;
  }
  // 잘린 행(맨 끝 이름만 있음)은 짝 맞추기에서 빼고 인식 못 한 줄로 둔다
  const mismatch = names.length - trailing !== amounts.length && names.length !== amounts.length;
  const n = Math.min(names.length, amounts.length);
  for (let i = 0; i < n; i += 1) {
    const a = amounts[i];
    const c = candidate('toss', `${names[i]}\n${a.line}`);
    c.date = date;
    c.merchant = cleanMerchant(names[i]);
    c.type = a.sign === '+' ? 'income' : 'expense';
    if (a.foreign) flagsFor(c, 'foreign');
    else c.amount = a.value;
    tossLabel(c, memberNames);
    if (mismatch || (c.amount == null && !a.foreign) || !date) flagsFor(c, 'uncertain');
    if (a.time) c.time = a.time;
    if (date && i === 0) c.dated = true;
    out.push(c);
  }
  // 금액만 남은 줄: 가맹점 없이 후보로(확인 필요). 이름만 남은 줄(잘린 행): 인식 못 한 줄
  for (let i = n; i < amounts.length; i += 1) {
    const a = amounts[i];
    const c = candidate('toss', a.line);
    c.date = date;
    c.type = a.sign === '+' ? 'income' : 'expense';
    if (a.foreign) flagsFor(c, 'foreign'); else c.amount = a.value;
    flagsFor(c, 'uncertain');
    out.push(c);
  }
  for (let i = n; i < names.length; i += 1) unparsed.push(names[i]);
  return out;
}

/**
 * 이어 붙일 화면의 토스 행. 글자 위치대로 나온 줄이라 금액마다 바로 위(또는 같은 줄)의 이름을 짝짓는다 —
 * 한 줄을 못 읽어도 아래 행들의 짝이 밀리지 않는다. 날짜 머리글 위의 행은 날짜를 비워 둔다(이어 붙인 뒤 채운다).
 */
function parseTossRows(lines, at, today, memberNames, lost) {
  const out = [];
  let date = null;
  let head = false; // 바로 위에 날짜 줄이 있었다
  let names = []; // 아직 금액을 못 만난 이름 줄
  let last = null; // 시각을 붙일 행
  const drop = () => { for (const n of names) lost.push({ ...n, bare: true }); names = []; };
  lines.forEach((line, i) => {
    if (!line) return;
    if (isTossDateLine(line)) { drop(); date = tossDate(line, today); head = true; last = null; return; }
    // '14:23 · 체크카드 -500,000원': 시각 줄 끝의 금액은 잔액이다(마이너스 통장은 부호가 붙는다)
    const meta = TIME_RE.test(line) && line.replace(/^\d{1,2}:\d{2}|[+-]?\s*[\d,]+\s*원$/g, '').replace(/[\s·|]+/g, '');
    const parts = meta === '' || TOSS_NOISE_RE.test(meta || '-') ? [line] : splitInlineAmount(line);
    const money = parts[parts.length - 1];
    const s = SIGNED_RE.exec(money);
    const own = FOREIGN_AMT_RE.test(money);
    const fx = !s && !own && !TIME_RE.test(line) ? LIST_FOREIGN_RE.exec(line) : null;
    if (s || own || fx) {
      const inline = fx ? fx[4] : parts.length > 1 && parts[0];
      const above = inline ? null : names.pop();
      const tidy = inline || !names.length; // 이름이 두 줄로 나뉘었거나 다른 글자가 섞였으면 확인 필요
      drop();
      const c = candidate('toss', above ? `${above.text}\n${line}` : line);
      c.at = above ? [above.at, at[i]] : [at[i]];
      c.date = date;
      c.merchant = cleanMerchant(inline || (above ? above.text : ''));
      c.type = (s ? s[1] : money.trim()[0]) === '+' ? 'income' : 'expense';
      if (s) c.amount = toAmount(s[2]);
      else {
        flagsFor(c, 'foreign');
        c.money = (fx ? fx[6] : money).toUpperCase().replace(/^[+-]\s*/, '').replace(/\s+/g, ' ');
      }
      tossLabel(c, memberNames);
      if (!tidy) c.odd = true;
      if (!tidy || !c.merchant || !date || (s && c.amount == null)) flagsFor(c, 'uncertain');
      if (date && head) c.dated = true;
      head = false;
      last = c;
      out.push(c);
      return;
    }
    if (TIME_RE.test(line)) {
      if (last && !last.time && !names.length) { last.time = clock(/\d{1,2}:\d{2}/.exec(line)[0]); last.at.push(at[i]); }
      return;
    }
    if (TOSS_NOISE_RE.test(line) || BALANCE_LABEL_RE.test(line) || isBalanceTail(line)) return;
    if (UNSIGNED_RE.test(line)) { if (!last) lost.push({ text: line, at: at[i] }); return; } // 행 아래의 부호 없는 금액은 잔액
    names.push({ text: line, at: at[i] });
  });
  drop();
  return out;
}

function parseToss(lines, today, memberNames, unparsed) {
  const out = [];
  let date = null;
  let block = [];
  const flush = () => {
    if (block.length) out.push(...parseTossBlock(date, block, memberNames, unparsed));
    block = [];
  };
  for (const line of lines) {
    if (isTossDateLine(line)) {
      flush();
      date = tossDate(line, today);
      continue;
    }
    block.push(line);
  }
  flush();
  return out;
}

// ---------- ④ 카드 앱 이용내역 목록 (네이버페이 카드 상세 등) ----------
// '12.05 행복마트 성수점 12,000원' + '10:20 일시불'. 같은 날 두 번째 거래부터는 날짜가 없고, 금액에 부호가 없다.

const LIST_ROW_RE = /^(?:(?:(20\d{2}|\d{2})\.\s*)?(\d{1,2})\.\s*(\d{1,2})\.?\s+)?(.*[가-힣A-Za-z].*?)\s*(-\s*)?(?<![\d,])(\d{1,3}(?:,\d{3})+|\d+)\s*원\s*[>›〉]?$/;
// 외화 결제 행: 원화 금액이 없고 '22 USD'·'US$ 22.00' 만 있다
const CURRENCY = 'USD|EUR|JPY|GBP|CNY|HKD|TWD|THB|VND|SGD|AUD|CAD|CHF|NZD|PHP|MYR|IDR|달러|유로|엔|위안';
const LIST_FOREIGN_RE = new RegExp(`^(?:(?:(20\\d{2}|\\d{2})\\.\\s*)?(\\d{1,2})\\.\\s*(\\d{1,2})\\.?\\s+)?(.*?[가-힣A-Za-z].*?)\\s*(-\\s*)?((?:US\\$|[$€¥£]|(?:${CURRENCY})\\s)\\s*\\d[\\d,]*(?:\\.\\d+)?|(?<![\\d,.])\\d[\\d,]*(?:\\.\\d+)?\\s*(?:${CURRENCY}))\\s*[>›〉]?$`, 'i');
const LIST_META_RE = /^\d{1,2}:\d{2}(?:\s*[·|]?\s*(일시불|할부|\d{1,2}\s*개월|(?:승인|결제)?\s*취소))*\s*[>›〉]?$/;
const PAY_KIND_RE = /일시불|할부|개월|취소/;

const nextFilled = (lines, i) => {
  let j = i + 1;
  while (j < lines.length && !lines[j]) j += 1;
  return j;
};

/** 목록의 한 행인가 → { date 조각, name, minus, amount } | null */
function listRow(line) {
  const won = LIST_ROW_RE.exec(line || '');
  const m = won || LIST_FOREIGN_RE.exec(line || '');
  if (!m || BALANCE_LABEL_RE.test(line) || isBalanceTail(line) || RECEIPT_HINT_RE.test(m[4]) || RECEIPT_EXCLUDE_RE.test(m[4])) return null;
  return { year: m[1], month: m[2], day: m[3], name: m[4], minus: !!m[5], amount: won ? toAmount(m[6]) : null, foreign: won ? '' : m[6].toUpperCase().replace(/\s+/g, ' ') };
}

/** i 번째 줄에서 목록이 시작되는가. 다른 형식과 헷갈리지 않게 바로 뒤의 시각 줄까지 확인한다 */
function startsCardList(lines, i) {
  let at = i;
  const header = isTossDateLine(lines[i]);
  if (header) at = nextFilled(lines, i);
  const row = listRow(lines[at]);
  if (!row || row.minus) return false;
  const meta = lines[nextFilled(lines, at)] || '';
  if (!LIST_META_RE.test(meta)) return false;
  // 외화 행은 토스 목록에도 부호 없이 나온다. 결제 방식까지 있고, 뒤에 부호 있는 원화 행이 없어야 카드 앱 목록이다
  if (row.foreign && (!PAY_KIND_RE.test(meta) || lines.slice(at + 1, at + 14).some((l) => SIGNED_RE.test(l) || SIGNED_INLINE_RE.test(l)))) return false;
  // 날짜가 화면 위로 잘린 행으로 시작하면 결제 방식(일시불 등)까지 있어야 인정한다
  return header || !!row.month || PAY_KIND_RE.test(meta);
}

function parseCardList(lines, today, at = []) {
  const out = [];
  let date = null;
  let header = false; // 바로 위에 날짜 줄이 있었다
  for (const [i, line] of lines.entries()) {
    if (isTossDateLine(line)) { date = tossDate(line, today); header = true; continue; }
    if (LIST_META_RE.test(line)) {
      const last = out[out.length - 1];
      if (last && !last.time) {
        last.time = clock(/\d{1,2}:\d{2}/.exec(line)[0]);
        last.raw += `\n${line}`;
        last.at.push(at[i]);
        if (/취소/.test(line)) flagsFor(last, 'cancel');
      } else if (last && /취소/.test(line)) {
        last.odd = true;
        flagsFor(last, 'uncertain'); // 둘째 시각 줄의 취소: 이 행의 것인지, 이름 줄을 못 읽은 다음 행의 것인지 알 수 없다
      }
      continue;
    }
    const row = listRow(line);
    if (row.month) {
      date = row.year ? resolveFullDate(row.year, Number(row.month), Number(row.day))
        : resolveMonthDay(Number(row.month), Number(row.day), today);
    }
    const c = candidate('card_list', line);
    c.at = [at[i]];
    if (row.month) c.inRow = true;
    c.date = date;
    c.merchant = cleanMerchant(row.name);
    c.amount = row.amount;
    if (date && (row.month || header)) c.dated = true;
    header = false;
    if (row.foreign) { // 원화 금액은 알 수 없다. 이름 뒤에 원래 금액을 붙여 사용자가 보고 원화로 넣게 한다
      flagsFor(c, 'foreign');
      c.money = row.foreign;
      const tail = ` (${row.foreign})`;
      c.merchant = `${c.merchant.slice(0, 100 - tail.length)}${tail}`;
    }
    if (row.minus) flagsFor(c, 'cancel');
    if (!c.date || !c.merchant || (c.amount == null && !row.foreign)) flagsFor(c, 'uncertain');
    out.push(c);
  }
  return out;
}

// ---------- ③ 영수증 ----------

const RECEIPT_HINT_RE = /합계|총액|결제\s*금액|받을\s*금액|공급\s*가액|부가세|부가가치세|사업자|영수증|매출전표|거스름|승인\s*금액/;
const RECEIPT_EXCLUDE_RE = /부가세|부가가치세|공급\s*가|과세|면세|받은\s*금액|거스름|잔돈|할인|봉사료|포인트/;
// 최종 결제액을 먼저 본다(할인 뒤 금액). 여러 값이 서로 다르면 '확인 필요'
const RECEIPT_KEYS = [
  /받을\s*금액/, /결제\s*금액/, /승인\s*금액/, /합\s*계(?:\s*금액)?/, /총\s*(?:결제\s*)?금?액/, /총\s*합계/,
];
const NUM_RE = /(\d{1,3}(?:,\d{3})+|\d+)(?:\s*원)?\s*$/;
const PURE_NUM_RE = /^(\d{1,3}(?:,\d{3})+|\d+)\s*원?$/;
const MERCHANT_SKIP_RE = /영수증|매출전표|고객용|가맹점용|카드사용|사업자|대표|TEL|전화|주소|POS|No[.:]|승인|카드|일시불|^\d|^[*\-=]+$/i;

function receiptDate(text, today) {
  let m = /(20\d{2})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})/.exec(text);
  if (m) return resolveFullDate(m[1], Number(m[2]), Number(m[3]));
  m = /(?:^|[^\d])(\d{2})[/.-](\d{1,2})[/.-](\d{1,2})(?:[^\d]|$)/.exec(text);
  if (m) return resolveFullDate(m[1], Number(m[2]), Number(m[3]));
  m = /(\d{1,2})월\s*(\d{1,2})일/.exec(text);
  if (m) return resolveMonthDay(Number(m[1]), Number(m[2]), today);
  return null;
}

function receiptMerchant(lines) {
  for (const line of lines) {
    const lab = /^(?:상\s*호(?:명)?|가맹점(?:명)?)\s*[:：]?\s*(.+)$/.exec(line);
    if (lab) return cleanMerchant(lab[1]);
  }
  for (const line of lines.slice(0, 6)) {
    if (MERCHANT_SKIP_RE.test(line)) continue;
    if ((line.match(/[가-힣A-Za-z]/g) || []).length < 2) continue;
    if (/\d{1,3}(,\d{3})+/.test(line)) continue;
    return cleanMerchant(line);
  }
  return '';
}

function parseReceipt(lines, today) {
  const c = candidate('receipt', lines.join('\n'));
  const text = lines.join('\n');
  c.date = receiptDate(text, today);
  c.merchant = receiptMerchant(lines);
  if (hasForeign(text)) flagsFor(c, 'foreign');

  const found = []; // { pri, value }
  lines.forEach((line, i) => {
    if (RECEIPT_EXCLUDE_RE.test(line)) return;
    const pri = RECEIPT_KEYS.findIndex((re) => re.test(line));
    if (pri < 0) return;
    const after = line.replace(RECEIPT_KEYS[pri], ' ');
    let num = NUM_RE.exec(after.trim());
    if (!num && lines[i + 1] && PURE_NUM_RE.test(lines[i + 1])) num = PURE_NUM_RE.exec(lines[i + 1]);
    const v = num ? toAmount(num[1]) : null;
    if (v != null) found.push({ pri, value: v });
  });
  if (!c.flags.includes('foreign')) {
    if (found.length) {
      found.sort((a, b) => a.pri - b.pri);
      c.amount = found[0].value;
      if (found.some((f) => f.value !== c.amount)) flagsFor(c, 'uncertain');
    } else {
      // 합계 표시를 못 찾음: 가장 큰 금액을 후보로 두고 확인 필요
      let best = null;
      for (const line of lines) {
        if (RECEIPT_EXCLUDE_RE.test(line)) continue;
        const m = NUM_RE.exec(line);
        const v = m && /,|원/.test(m[0]) ? toAmount(m[1]) : null;
        if (v != null && (best == null || v > best)) best = v;
      }
      c.amount = best;
      flagsFor(c, 'uncertain');
    }
  }
  if (!c.date || !c.merchant || (c.amount == null && !c.flags.includes('foreign'))) flagsFor(c, 'uncertain');
  if (c.date && isFutureDate(c.date, today)) flagsFor(c, 'uncertain');
  return c;
}

// ---------- 분할 · 판별 ----------

/** OCR 이 '원' 을 '윈'·'웬' 으로 읽은 경우(숫자 바로 뒤만) 바로잡는다 */
function fixOcrWon(line) {
  return line.replace(/(\d)\s*[윈웬](?=$|[\s(),.·|])/g, '$1원');
}

/** 날짜 머리글 줄이면 그 날짜(없는 날짜면 null), 머리글이 아니면 undefined */
export const headerDate = (line, today) => (isTossDateLine(line) ? tossDate(line, today) : undefined);

/** 토스 날짜 헤더 뒤 가까운 곳에 부호 있는 금액 줄이 있어야 토스 블록으로 본다(영수증의 날짜 줄 오인 방지) */
function looksLikeToss(lines, i) {
  for (let j = i + 1; j < Math.min(lines.length, i + 14); j += 1) {
    if (isSignedLine(lines[j])) return true;
    if (SMS_START_RE.test(lines[j])) return false;
  }
  return false;
}

/**
 * 텍스트 → 덩어리 [{ kind: 'sms'|'toss'|'card_list'|'other', lines, at(원래 줄 번호) }]
 * - SMS: '[Web발신]' 또는 "카드사명 … 승인/취소" 줄에서 시작, 다음 시작 줄·빈 줄·토스 헤더 전까지
 * - 토스: 날짜 헤더에서 시작, 다음 SMS 시작 전까지 (빈 줄은 무시)
 * - 그 밖: other (빈 줄로 나눔) → 영수증 판별, 아니면 인식 못 한 줄
 */
function segment(rawLines) {
  const chunks = [];
  let cur = null;
  const add = (line, i) => { cur.lines.push(line); cur.at.push(i); };
  const push = () => { if (cur && cur.lines.length) chunks.push(cur); cur = null; };
  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i];
    if (!line) {
      if (cur && cur.kind === 'sms' && cur.lines.every((l) => WEB_RE.test(l) && l.replace(WEB_RE, '').trim() === '')) continue;
      if (cur && cur.kind === 'toss') {
        // 빈 줄 뒤에 토스 행(날짜 헤더나 ±금액)이 이어지면 같은 목록, 아니면 목록 끝
        let j = i + 1;
        while (j < rawLines.length && !rawLines[j]) j += 1;
        if (j < rawLines.length && (isTossDateLine(rawLines[j]) || looksLikeToss(rawLines, j - 1))) continue;
        push();
        continue;
      }
      if (cur && cur.kind === 'other') { add('', i); continue; }
      push();
      continue;
    }
    if (!(cur && (cur.kind === 'toss' || cur.kind === 'sms')) && startsCardList(rawLines, i)) {
      push();
      const list = [];
      const at = [];
      let j = i;
      for (; j < rawLines.length; j += 1) {
        const l = rawLines[j];
        if (!l) continue;
        if (!isTossDateLine(l) && !LIST_META_RE.test(l) && !listRow(l)) break;
        list.push(l);
        at.push(j);
      }
      chunks.push({ kind: 'card_list', lines: list, at });
      i = j - 1;
      continue;
    }
    const webOnly = WEB_RE.test(line) && line.replace(WEB_RE, '').trim() === '';
    if (webOnly || SMS_START_RE.test(line)) {
      // '[Web발신]' 한 줄 뒤의 카드사 줄은 같은 문자
      const prevWebOnly = cur && cur.kind === 'sms' && cur.lines.length === 1 && WEB_RE.test(cur.lines[0]) && cur.lines[0].replace(WEB_RE, '').trim() === '';
      if (!prevWebOnly) { push(); cur = { kind: 'sms', lines: [], at: [] }; }
      add(line, i);
      continue;
    }
    if (isTossDateLine(line) && (cur && cur.kind === 'toss' ? true : looksLikeToss(rawLines, i))) {
      if (!cur || cur.kind !== 'toss') { push(); cur = { kind: 'toss', lines: [], at: [] }; }
      add(line, i);
      continue;
    }
    if (!cur) cur = { kind: 'other', lines: [], at: [] };
    add(line, i);
  }
  push();
  // other 덩어리의 꼬리 빈 줄 제거
  for (const c of chunks) while (c.lines.length && !c.lines[c.lines.length - 1]) c.lines.pop();
  return chunks.filter((c) => c.lines.length);
}

const hasTotal = (lines) => lines.some((l, i) => !RECEIPT_EXCLUDE_RE.test(l) && RECEIPT_KEYS.some((re) => re.test(l))
  && (NUM_RE.test(l) || PURE_NUM_RE.test(lines[i + 1] || '')));
const hasDate = (lines) => /(20\d{2})\s*[-./년]\s*\d{1,2}\s*[-./월]\s*\d{1,2}|(?:^|[^\d])\d{2}[/.-]\d{1,2}[/.-]\d{1,2}(?:[^\d]|$)/.test(lines.join('\n'));

/**
 * 빈 줄로 나뉜 문단들을 영수증 단위로 묶는다. 영수증 안에도 빈 줄이 있을 수 있으므로,
 * 지금 묶음에 이미 합계가 있고 다음 문단에 자기 합계나 날짜가 있으면 새 영수증으로 본다.
 */
function splitReceipts(lines) {
  const paras = [];
  let p = [];
  for (const l of lines) {
    if (l) p.push(l);
    else if (p.length) { paras.push(p); p = []; }
  }
  if (p.length) paras.push(p);
  const groups = [];
  let cur = null;
  for (const para of paras) {
    if (cur && hasTotal(cur) && (hasTotal(para) || hasDate(para))) { groups.push(cur); cur = null; }
    cur = cur ? cur.concat(para) : para.slice();
  }
  if (cur) groups.push(cur);
  return groups;
}

/** 영수증 덩어리인가: 합계류 표시가 있고 금액 숫자가 있음 */
function looksLikeReceipt(lines) {
  const text = lines.join('\n');
  return RECEIPT_HINT_RE.test(text) && /\d{1,3}(,\d{3})+|\d{3,}/.test(text);
}

/** 파서가 보는 줄(빈 줄 포함). 입력의 줄 번호와 그대로 대응한다 */
export function pasteLines(text) {
  return cleanText(text).split('\n').map((l) => fixOcrWon(l.replace(/\s+/g, ' ').trim()));
}

/**
 * 붙여넣은 텍스트 → 후보 목록.
 * opts: { today: 'YYYY-MM-DD'(로컬, 필수), memberNames: [표시 이름…], list: 이어 붙일 화면(위 설명) }
 */
export function parsePaste(text, { today, memberNames = [], list = false } = {}) {
  if (!today) throw new Error('today 필요');
  const lines = pasteLines(text);
  const candidates = [];
  const unparsed = [];
  const lost = [];
  const names = memberNames.map((n) => String(n || '').trim()).filter((n) => n.length >= 2);
  const chunks = segment(lines);
  const miss = (chunk, keep) => chunk.lines.forEach((l, i) => { if (l && keep(l)) { unparsed.push(l); lost.push({ text: l, at: chunk.at[i] }); } });
  const located = (c, at) => { c.at = at; return c; };
  chunks.forEach((chunk, ci) => {
    if (chunk.kind === 'sms') {
      // '[Web발신]' 뒤에 승인·취소 문자가 아닌 안내 문자가 온 경우 → 인식 못 한 줄
      if (!chunk.lines.some((l) => SMS_START_RE.test(l))) {
        miss(chunk, (l) => l.replace(WEB_RE, '').trim());
        return;
      }
      candidates.push(located(parseSms(chunk.lines, today), chunk.at));
    } else if (chunk.kind === 'toss') {
      candidates.push(...(list ? parseTossRows(chunk.lines, chunk.at, today, names, lost) : parseToss(chunk.lines, today, names, unparsed)));
    } else if (chunk.kind === 'card_list') {
      candidates.push(...parseCardList(chunk.lines, today, chunk.at));
    } else {
      // 카드 앱 목록 위·아래의 화면 글자(상태 표시줄·메뉴)는 금액이 있는 줄만 '인식 못 한 줄' 로 남긴다
      const nearList = [chunks[ci - 1], chunks[ci + 1]].some((c) => c && c.kind === 'card_list');
      const filled = chunk.at.filter((_, i) => chunk.lines[i]);
      for (const group of splitReceipts(chunk.lines)) {
        const at = filled.splice(0, group.length);
        if (looksLikeReceipt(group)) candidates.push(located(parseReceipt(group, today), at));
        else if (list && group.some((l) => SIGNED_RE.test(l) || SIGNED_INLINE_RE.test(l))) candidates.push(...parseTossRows(group, at, today, names, lost));
        else miss({ lines: group, at }, (l) => !nearList || /\d\s*원/.test(l));
      }
    }
  });
  if (list) return { candidates, unparsed: lost.map((l) => l.text), lost };
  for (const c of candidates) { delete c.at; delete c.inRow; delete c.odd; }
  return { candidates, unparsed };
}

/** 인식 못 한 줄 → 수동 입력 시트에 채울 값 { memo, amount?, date?, type? } */
export function guessFromLine(line, today) {
  const s = cleanText(line).trim();
  const out = { memo: '' };
  const am = /([+-])?\s*(\d{1,3}(?:,\d{3})+|\d+)\s*원/.exec(s);
  if (am) {
    const v = toAmount(am[2]);
    if (v != null) out.amount = v;
    if (am[1] === '+') out.type = 'income';
  }
  const dm = /(\d{1,2})[/.](\d{1,2})/.exec(s) || /(\d{1,2})월\s*(\d{1,2})일/.exec(s);
  if (dm) {
    const d = resolveMonthDay(Number(dm[1]), Number(dm[2]), today);
    if (d) out.date = d;
  }
  out.memo = cleanMerchant(s.replace(/([+-])?\s*(\d{1,3}(?:,\d{3})+|\d+)\s*원/g, ' ').replace(/\d{1,2}[/.]\d{1,2}(\s*\d{1,2}:\d{2})?/g, ' ')).slice(0, 100);
  return out;
}
