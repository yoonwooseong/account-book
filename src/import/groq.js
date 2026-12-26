// B-034 Groq 무료 플랜 비전 인식(BYOK). OpenAI 호환 chat/completions 를 fetch 로 직접 호출한다(SDK 없음).
// - 키는 Authorization: Bearer 헤더로 https://api.groq.com 요청에만 붙는다. 로그·URL·오류 메시지에 넣지 않는다.
// - 지시문·스키마·결과 재검증은 claude.js 의 buildPrompt / buildSchema / toCandidates 를 그대로 쓴다(복사 없음).
// - 실측(2026-12-21): CORS 허용(ACAO *), 401 에도 ACAO 있음, expose-headers 없음 → retry-after 는 보통 못 읽는다.
import { buildPrompt, buildSchema, toCandidates, KINDS } from './claude.js';
import { forAi } from '../categories.js';

export const GROQ_ORIGIN = 'https://api.groq.com';
export const GROQ_URL = `${GROQ_ORIGIN}/openai/v1/chat/completions`;
export const GROQ_MODELS_URL = `${GROQ_ORIGIN}/openai/v1/models`;
export const DEFAULT_GROQ_MODEL = 'qwen/qwen3.8-27b'; // Preview 모델 → 설정에서 바꿀 수 있음(코드 상수는 여기 1곳)
export const MAX_COMPLETION_TOKENS = 4096;
export const REASONING_EFFORT = 'none'; // ⏳ 키 수령 후 허용 여부 확인. 거절(400)되면 이 필드 없이 1회 다시 보낸다
export const RETRY_WAIT_MS = 5000; // 429: retry-after 를 못 읽을 때 기다리는 시간
export const RETRY_MAX_MS = 20000;

const MESSAGES = {
  key: 'Groq 키가 올바르지 않거나 삭제됐어요',
  forbidden: '이 키로는 요청할 수 없어요(지역·권한 확인)',
  bad_request: '이미지를 처리하지 못했어요(크기·형식 확인)',
  model_gone: '이 모델이 내려갔어요. 설정에서 다른 비전 모델 ID 를 넣어 주세요',
  rate: '오늘 무료 한도를 다 썼거나 요청이 많아요',
  network: 'Groq 에 연결하지 못했어요',
  offline: '오프라인에서는 붙여넣기를 이용하세요',
  aborted: '분석을 취소했어요',
  max_tokens: '내역이 너무 많아요, 나눠서 올려주세요',
  bad_response: 'AI 결과를 읽지 못했어요. 다시 시도하거나 기기 안에서 인식해 보세요',
  no_key: '설정 > 사진 자동 인식에서 Groq 키를 먼저 넣어 주세요',
  other: 'Groq 분석 중 오류가 났어요. 잠시 후 다시 시도하세요',
};

export class GroqError extends Error {
  constructor(code, status = 0) {
    super(MESSAGES[code] || MESSAGES.other);
    this.name = 'GroqError';
    this.code = code;
    this.status = status;
  }
}

/** 키 형식(공백 제거 후). 실제 유효성은 연결 테스트로 확인 */
export function isValidGroqKey(key) {
  return /^gsk_[A-Za-z0-9]{16,}$/.test(String(key || ''));
}

/** 사용자가 넣는 모델 ID 형식(예: qwen/qwen3.8-27b) */
export function isValidModelId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/.test(id);
}

/** 화면 표시용 'gsk_…abcd'. 원문은 다시 보여 주지 않는다 */
export function maskGroqKey(key) {
  const k = String(key || '');
  if (!k) return '';
  return `${k.startsWith('gsk_') ? 'gsk_' : ''}…${k.slice(-4)}`;
}

// ---------- 요청 ----------

/** 이미지 1장 요청 본문 */
export function buildGroqRequest({ model, imageBase64, mediaType = 'image/jpeg', today, categories, memberNames, reasoning = true }) {
  const body = {
    model: isValidModelId(model) ? model : DEFAULT_GROQ_MODEL,
    messages: [{
      role: 'user',
      content: [
        { type: 'text', text: buildPrompt({ today, categories, memberNames }) },
        { type: 'image_url', image_url: { url: `data:${mediaType};base64,${String(imageBase64).replace(/\s+/g, '')}` } },
      ],
    }],
    response_format: {
      type: 'json_schema',
      json_schema: { name: 'transactions', strict: true, schema: buildSchema(forAi(categories).map((c) => c.id)) },
    },
    max_completion_tokens: MAX_COMPLETION_TOKENS,
  };
  if (reasoning) body.reasoning_effort = REASONING_EFFORT;
  return body;
}

function fetchOpts(apiKey, signal, init) {
  return {
    ...init,
    headers: { authorization: `Bearer ${apiKey}`, ...(init.body ? { 'content-type': 'application/json' } : {}) },
    signal,
    cache: 'no-store',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
  };
}

/** 오류 응답 본문 { error: { code, message } } 에서 분류용 정보만 꺼낸다(화면에는 내보내지 않음) */
async function errorInfo(res) {
  try {
    const j = await res.json();
    const e = (j && j.error) || {};
    return { code: String(e.code || ''), message: String(e.message || '') };
  } catch (_) {
    return { code: '', message: '' };
  }
}

function retryAfterMs(res) {
  let v = null;
  try { v = res.headers && typeof res.headers.get === 'function' ? res.headers.get('retry-after') : null; } catch (_) { v = null; }
  const n = Number(v);
  if (v != null && v !== '' && Number.isFinite(n) && n >= 0) return Math.min(RETRY_MAX_MS, Math.round(n * 1000));
  return RETRY_WAIT_MS;
}

const defaultSleep = (ms, signal) => new Promise((resolve, reject) => {
  const t = setTimeout(resolve, ms);
  if (signal) {
    signal.addEventListener('abort', () => {
      clearTimeout(t);
      const e = new Error('aborted');
      e.name = 'AbortError';
      reject(e);
    }, { once: true });
  }
});

/**
 * GET/POST 1회 + 오류 매핑. 429 는 기다렸다 1회만 다시 보낸다.
 * opts: { apiKey, url, body?, fetch, signal, isOnline, sleep }
 */
export async function groqFetch({ apiKey, url, body, fetch: fetchImpl, signal, isOnline, sleep = defaultSleep }) {
  if (!apiKey) throw new GroqError('no_key');
  if (isOnline && !isOnline()) throw new GroqError('offline');
  const doFetch = fetchImpl || ((...a) => globalThis.fetch(...a));
  const init = body ? { method: 'POST', body: JSON.stringify(body) } : { method: 'GET' };
  for (let attempt = 0; ; attempt += 1) {
    let res;
    try {
      res = await doFetch(url, fetchOpts(apiKey, signal, init));
    } catch (e) {
      if ((e && e.name === 'AbortError') || (signal && signal.aborted)) throw new GroqError('aborted');
      throw new GroqError(isOnline && !isOnline() ? 'offline' : 'network');
    }
    if (res.ok) {
      try {
        return await res.json();
      } catch (e) {
        if ((e && e.name === 'AbortError') || (signal && signal.aborted)) throw new GroqError('aborted');
        throw new GroqError('bad_response', res.status);
      }
    }
    const s = res.status;
    if (s === 429 && attempt === 0) {
      try {
        await sleep(retryAfterMs(res), signal);
      } catch (_) {
        throw new GroqError('aborted');
      }
      if (signal && signal.aborted) throw new GroqError('aborted');
      continue;
    }
    if (s === 401) throw new GroqError('key', s);
    if (s === 403) throw new GroqError('forbidden', s);
    if (s === 429) throw new GroqError('rate', s);
    if (s === 404 || s === 400 || s === 413 || s === 422) {
      const info = await errorInfo(res);
      if (info.code === 'model_not_found' || (s === 404 && /model/i.test(info.message))) throw new GroqError('model_gone', s);
      const e = new GroqError('bad_request', s);
      e.reasoningRejected = s === 400 && /reasoning/i.test(info.message);
      throw e;
    }
    if (s >= 500) throw new GroqError('network', s);
    throw new GroqError('other', s);
  }
}

// ---------- 응답 ----------

/** choices[0].finish_reason === 'stop' 일 때만 content 를 JSON 으로 읽는다 */
export function extractGroqStructured(json) {
  const ch = json && Array.isArray(json.choices) ? json.choices[0] : null;
  if (!ch || typeof ch !== 'object') throw new GroqError('bad_response');
  if (ch.finish_reason === 'length') throw new GroqError('max_tokens');
  if (ch.finish_reason !== 'stop') throw new GroqError('bad_response');
  const content = ch.message && typeof ch.message.content === 'string' ? ch.message.content : '';
  let obj;
  try { obj = JSON.parse(content); } catch (_) { throw new GroqError('bad_response'); }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj) || !Array.isArray(obj.transactions)) throw new GroqError('bad_response');
  return obj;
}

export function groqUsage(json) {
  const u = (json && json.usage) || {};
  const n = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);
  return { input: n(u.prompt_tokens), output: n(u.completion_tokens) };
}

/** '무료(Groq 무료 플랜) · 입력 5,012 · 출력 1,830 토큰' — 원화 금액은 표시하지 않는다 */
export function formatGroqCost(usage) {
  const n = (v) => v.toLocaleString('ko-KR');
  return `무료(Groq 무료 플랜) · 입력 ${n(usage.input)} · 출력 ${n(usage.output)} 토큰`;
}

/**
 * 이미지 1장 분석 → { kind, candidates, usage }
 * opts: { apiKey, model, imageBase64, mediaType, today, settings, memberNames, fetch, signal, isOnline, sleep }
 */
export async function analyzeImageGroq(opts) {
  const categories = opts.settings.categories || [];
  const send = (reasoning) => groqFetch({
    apiKey: opts.apiKey, url: GROQ_URL, body: buildGroqRequest({ ...opts, categories, reasoning }),
    fetch: opts.fetch, signal: opts.signal, isOnline: opts.isOnline, sleep: opts.sleep,
  });
  let json;
  try {
    json = await send(true);
  } catch (e) {
    if (!(e instanceof GroqError) || !e.reasoningRejected) throw e;
    json = await send(false); // 이 모델이 reasoning_effort 를 받지 않음 → 빼고 1회 다시
  }
  const usage = groqUsage(json);
  const obj = extractGroqStructured(json);
  return { kind: KINDS.includes(obj.kind) ? obj.kind : 'other', candidates: toCandidates(obj, opts), usage };
}

/** 연결 테스트: GET /models 로 키 확인 + 설정 모델이 목록에 있는지. 반환 { ok, message } */
export async function testGroqKey({ apiKey, model, fetch: fetchImpl, isOnline }) {
  const want = isValidModelId(model) ? model : DEFAULT_GROQ_MODEL;
  try {
    const json = await groqFetch({ apiKey, url: GROQ_MODELS_URL, fetch: fetchImpl, isOnline, sleep: async () => {} });
    const ids = json && Array.isArray(json.data) ? json.data.map((m) => m && m.id) : [];
    if (!ids.includes(want)) return { ok: false, message: MESSAGES.model_gone };
    return { ok: true, message: '연결됐어요. 사진을 올리면 Groq 무료 AI 가 읽어요' };
  } catch (e) {
    return { ok: false, message: e instanceof GroqError ? e.message : MESSAGES.other };
  }
}
