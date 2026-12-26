// B-030 Claude API 비전(BYOK). 빌드 없는 프로젝트라 SDK 대신 fetch(raw HTTP)로 호출한다.
// - 키는 x-api-key 헤더로 https://api.anthropic.com 요청에만 붙인다. 로그·URL·오류 메시지에 넣지 않는다.
// - 모델 출력은 신뢰하지 않는다: 스키마로 받은 JSON 도 앱에서 다시 검증하고, 화면에는 textContent 로만 넣는다.
import { isValidDate, MAX_AMOUNT, TYPES } from '../model.js';
import { forAi } from '../categories.js';
import { hasForeign, isFutureDate } from './normalize.js';

export const API_URL = 'https://api.anthropic.com/v1/messages';
export const API_VERSION = '2026-10-21';
export const MAX_TOKENS = 8000;
export const DEFAULT_MODEL = 'claude-haiku-5-5';
export const MAX_IMAGES = 10;
export const MAX_BASE64 = 10 * 1024 * 1024; // 이미지 1장 base64 기준 10MB
export const KRW_PER_USD = 1450; // 고정 가정

// 모델별 단가(USD / 100만 토큰) — 2026-12 기준(import-research). 바뀌면 여기만 고친다.
export const MODELS = {
  'claude-haiku-5-5': { label: '빠름·저렴 (Haiku 5.5)', input: 0.10, output: 0.50 },
  'claude-sonnet-5-5': { label: '정확도 우선 (Sonnet 5.5)', input: 2, output: 10 },
};

export const LABELS = ['none', 'cancel', 'transfer', 'card_bill', 'foreign', 'uncertain'];
export const KINDS = ['toss', 'receipt', 'card_sms', 'other'];

const MESSAGES = {
  key: 'API 키가 올바르지 않거나 만료됐어요. 조직 설정 때문에 브라우저 호출이 막혔을 수도 있어요',
  forbidden: '이 API 키로는 요청할 수 없어요(권한·워크스페이스·조직 설정을 확인하세요)',
  rate: '요청이 많아요. 잠시 후 다시 시도하세요',
  overloaded: 'Claude 서버가 바빠요. 잠시 후 다시 시도하세요',
  bad_request: '이미지를 처리하지 못했어요(크기·형식 확인)',
  network: 'Claude 에 연결하지 못했어요. 네트워크를 확인하세요(조직 설정 때문에 브라우저 호출이 막혔을 수도 있어요)',
  offline: '오프라인에서는 붙여넣기를 이용하세요',
  aborted: '분석을 취소했어요',
  refusal: '이 이미지는 분석할 수 없다는 응답을 받았어요. 다른 캡쳐로 시도해 주세요',
  max_tokens: '내역이 너무 많아요, 나눠서 올려주세요',
  bad_response: 'AI 결과를 읽지 못했어요. 다시 시도하거나 붙여넣기를 이용하세요',
  no_key: '설정 > 사진 자동 인식 > Claude 에서 API 키를 먼저 넣어 주세요',
  other: 'AI 분석 중 오류가 났어요. 잠시 후 다시 시도하세요',
};

export class ClaudeError extends Error {
  constructor(code, status = 0) {
    super(MESSAGES[code] || MESSAGES.other);
    this.name = 'ClaudeError';
    this.code = code;
    this.status = status;
  }
}

export function errorForStatus(status) {
  if (status === 401) return new ClaudeError('key', status);
  if (status === 403) return new ClaudeError('forbidden', status);
  if (status === 429) return new ClaudeError('rate', status);
  if (status === 400 || status === 413) return new ClaudeError('bad_request', status);
  if (status === 529 || status >= 500) return new ClaudeError('overloaded', status);
  return new ClaudeError('other', status);
}

/** 키 형식(공백 제거 후) — 실제 유효성은 연결 테스트로 확인 */
export function isValidKeyFormat(key) {
  return /^sk-ant-[A-Za-z0-9_-]{8,}$/.test(String(key || ''));
}

/** 화면 표시용 'sk-ant-…abcd'. 원문은 다시 보여 주지 않는다 */
export function maskKey(key) {
  const k = String(key || '');
  if (!k) return '';
  return `${k.startsWith('sk-ant-') ? 'sk-ant-' : ''}…${k.slice(-4)}`;
}

// ---------- 요청 ----------

/** 구조화 출력 스키마. category 는 현재 settings 의 카테고리 id + 'unknown' */
export function buildSchema(categoryIds) {
  const cats = [...new Set([...categoryIds.filter((x) => typeof x === 'string' && x), 'unknown'])];
  return {
    type: 'object',
    additionalProperties: false,
    required: ['kind', 'transactions'],
    properties: {
      kind: { type: 'string', enum: KINDS },
      transactions: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['date', 'amount', 'direction', 'merchant', 'label', 'category'],
          properties: {
            date: { type: 'string', description: 'YYYY-MM-DD, 모르면 빈 문자열' },
            amount: { type: 'integer', description: '원 단위 양의 정수. 외화·판독 불가면 0' },
            direction: { type: 'string', enum: ['out', 'in'] },
            merchant: { type: 'string' },
            label: { type: 'string', enum: LABELS },
            category: { type: 'string', enum: cats },
          },
        },
      },
    },
  };
}

export function buildPrompt({ today, categories, memberNames = [] }) {
  const catLines = forAi(categories)
    .filter((c) => !c.hidden)
    .map((c) => `- ${c.id}: ${c.name} (${c.type === 'income' ? '수입' : c.type === 'saving' ? '저축' : '지출'})`)
    .join('\n');
  const names = memberNames.filter(Boolean).join(', ') || '(없음)';
  return [
    '이 이미지는 한국 가계부에 넣을 금융 캡쳐(토스 거래내역, 영수증, 카드 승인 문자 중 하나)입니다.',
    '이미지에 보이는 거래만 추출해 JSON 으로 답하세요. 지어내지 마세요.',
    `오늘 날짜: ${today} (한국 시간). 연도가 없으면 올해로 보되, 그 날짜가 오늘+1일보다 미래면 작년으로 보세요.`,
    '공통: amount 는 원 단위 양의 정수(쉼표 없이). 출금·결제는 direction "out", 입금은 "in". 외화($, USD, 해외)면 amount 0, label "foreign".',
    '판독이 애매하거나 잘린 숫자는 label "uncertain". 카테고리는 아래 목록 id 중 하나, 모르면 "unknown".',
    '유형별 기준:',
    '- 토스 거래내역(kind "toss"): 화면의 거래 행마다 1건. 위쪽 날짜 헤더(예: 12월 20일, 오늘, 어제)를 아래 행에 적용. 행 오른쪽 아래 작은 잔액 숫자는 무시. '
      + `본인·배우자 간 이체(내 계좌, 이체, 토스뱅크↔, 이름: ${names})는 label "transfer". ○○카드 대금·결제 출금은 label "card_bill". 화면 위·아래에서 잘린 행은 빼세요.`,
    '- 영수증(kind "receipt"): 항상 1건. 합계·총액·결제금액·받을금액 중 실제 결제액. 부가세·공급가액·받은금액·거스름돈은 쓰지 않음. 품목별로 나누지 않음. 가맹점은 맨 위 상호.',
    '- 카드 승인 문자(kind "card_sms"): 문자 1개 = 1건. 승인 금액만(누적·잔여한도·포인트 무시). 취소 문자는 label "cancel". 할부는 승인일에 전액.',
    '카테고리 목록:',
    catLines,
  ].join('\n');
}

/** 이미지 1장 요청 본문. temperature·top_p·top_k·thinking 은 보내지 않는다 */
export function buildImageRequest({ model, imageBase64, mediaType = 'image/jpeg', today, categories, memberNames }) {
  return {
    model: MODELS[model] ? model : DEFAULT_MODEL,
    max_tokens: MAX_TOKENS,
    messages: [{
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: mediaType, data: String(imageBase64).replace(/\s+/g, '') } },
        { type: 'text', text: buildPrompt({ today, categories, memberNames }) },
      ],
    }],
    output_config: {
      effort: 'low',
      format: { type: 'json_schema', schema: buildSchema(forAi(categories).map((c) => c.id)) },
    },
  };
}

function headers(apiKey) {
  return {
    'content-type': 'application/json',
    'x-api-key': apiKey,
    'anthropic-version': API_VERSION,
    'anthropic-dangerous-direct-browser-access': 'true',
  };
}

/** POST /v1/messages. 성공 시 응답 JSON, 실패 시 ClaudeError(키·본문 미포함) */
export async function postMessages({ apiKey, body, fetch: fetchImpl, signal, isOnline }) {
  if (!apiKey) throw new ClaudeError('no_key');
  if (isOnline && !isOnline()) throw new ClaudeError('offline');
  const doFetch = fetchImpl || ((...a) => globalThis.fetch(...a));
  let res;
  try {
    res = await doFetch(API_URL, {
      method: 'POST',
      headers: headers(apiKey),
      body: JSON.stringify(body),
      signal,
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    });
  } catch (e) {
    if (e && e.name === 'AbortError') throw new ClaudeError('aborted');
    throw new ClaudeError(isOnline && !isOnline() ? 'offline' : 'network');
  }
  if (!res.ok) throw errorForStatus(res.status);
  try {
    return await res.json();
  } catch (e) {
    if (e && e.name === 'AbortError') throw new ClaudeError('aborted');
    throw new ClaudeError('bad_response', res.status);
  }
}

// ---------- 응답 ----------

/** 응답 → 스키마 객체. stop_reason 이 end_turn 일 때만 파싱한다 */
export function extractStructured(json) {
  if (!json || typeof json !== 'object') throw new ClaudeError('bad_response');
  if (json.stop_reason === 'refusal') throw new ClaudeError('refusal');
  if (json.stop_reason === 'max_tokens') throw new ClaudeError('max_tokens');
  if (json.stop_reason !== 'end_turn') throw new ClaudeError('bad_response');
  const block = Array.isArray(json.content) ? json.content.find((b) => b && b.type === 'text' && typeof b.text === 'string') : null;
  if (!block) throw new ClaudeError('bad_response');
  let obj;
  try { obj = JSON.parse(block.text); } catch (_) { throw new ClaudeError('bad_response'); }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj) || !Array.isArray(obj.transactions)) throw new ClaudeError('bad_response');
  return obj;
}

export function usageOf(json) {
  const u = (json && json.usage) || {};
  const n = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);
  return {
    input: n(u.input_tokens) + n(u.cache_creation_input_tokens) + n(u.cache_read_input_tokens),
    output: n(u.output_tokens),
  };
}

/**
 * 모델 결과 → 후보[] (B-011 과 같은 형식). 검증 실패 필드는 비우고 uncertain.
 * opts: { today, settings }
 */
export function toCandidates(obj, { today, settings }) {
  const kind = KINDS.includes(obj.kind) ? obj.kind : 'other';
  const cats = new Map((settings.categories || []).map((c) => [c.id, c]));
  const out = [];
  for (const t of obj.transactions.slice(0, 200)) {
    if (!t || typeof t !== 'object') continue;
    const flags = [];
    const merchant = typeof t.merchant === 'string'
      ? t.merchant.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) : '';
    let date = typeof t.date === 'string' && isValidDate(t.date) ? t.date : null;
    if (!date || isFutureDate(date, today)) flags.push('uncertain');
    if (date && isFutureDate(date, today)) date = null;
    let amount = Number.isInteger(t.amount) && t.amount >= 1 && t.amount <= MAX_AMOUNT ? t.amount : null;
    const label = LABELS.includes(t.label) ? t.label : 'uncertain';
    if (label !== 'none' && !flags.includes(label)) flags.push(label);
    if (label === 'foreign' || hasForeign(merchant)) {
      amount = null;
      if (!flags.includes('foreign')) flags.push('foreign');
    } else if (amount == null && !flags.includes('uncertain')) flags.push('uncertain');
    if (!merchant && !flags.includes('uncertain')) flags.push('uncertain');
    const direction = t.direction === 'in' ? 'in' : t.direction === 'out' ? 'out' : null;
    if (!direction && !flags.includes('uncertain')) flags.push('uncertain');
    const c = cats.get(t.category);
    let type = direction === 'in' ? 'income' : 'expense';
    if (direction !== 'in' && c && c.type === 'saving') type = 'saving';
    const aiCategory = c && c.type === type && TYPES.includes(c.type) ? c.id : null;
    out.push({
      date, type, amount, merchant, kind, flags, aiCategory,
      raw: `AI: ${merchant} ${amount != null ? amount : ''}`.trim(),
    });
  }
  return out;
}

/** usage → 비용 { input, output, usd, krw } */
export function estimateCost(usage, model) {
  const p = MODELS[model] || MODELS[DEFAULT_MODEL];
  const usd = (usage.input * p.input + usage.output * p.output) / 1e6;
  return { input: usage.input, output: usage.output, usd, krw: usd * KRW_PER_USD };
}

/** '입력 5,012 · 출력 1,830 토큰 ≈ $0.0014 (약 2원)' */
export function formatCost(cost) {
  const n = (v) => v.toLocaleString('ko-KR');
  const won = cost.krw < 1 ? '1원 미만' : `약 ${n(Math.round(cost.krw))}원`;
  return `입력 ${n(cost.input)} · 출력 ${n(cost.output)} 토큰 ≈ $${cost.usd.toFixed(4)} (${won})`;
}

/**
 * 이미지 1장 분석 → { kind, candidates, usage }
 * opts: { apiKey, model, imageBase64, mediaType, today, settings, memberNames, fetch, signal, isOnline }
 */
export async function analyzeImage(opts) {
  const body = buildImageRequest({ ...opts, categories: opts.settings.categories || [] });
  const json = await postMessages({ apiKey: opts.apiKey, body, fetch: opts.fetch, signal: opts.signal, isOnline: opts.isOnline });
  const usage = usageOf(json);
  const obj = extractStructured(json);
  return { kind: KINDS.includes(obj.kind) ? obj.kind : 'other', candidates: toCandidates(obj, opts), usage };
}

/** 연결 테스트: 작은 텍스트 요청 1회. 반환 { ok, message } */
export async function testKey({ apiKey, model, fetch: fetchImpl, isOnline }) {
  const body = {
    model: MODELS[model] ? model : DEFAULT_MODEL,
    max_tokens: 16,
    messages: [{ role: 'user', content: '연결 테스트입니다. "ok" 한 단어로만 답하세요.' }],
  };
  try {
    await postMessages({ apiKey, body, fetch: fetchImpl, isOnline });
    return { ok: true, message: '연결됐어요. 사진 인식을 쓸 수 있어요' };
  } catch (e) {
    return { ok: false, message: e instanceof ClaudeError ? e.message : MESSAGES.other };
  }
}
