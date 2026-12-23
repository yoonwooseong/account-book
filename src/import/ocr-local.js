// B-035 기기 안 OCR (브라우저 전용): PaddleOCR PP-OCRv5(한국어) + onnxruntime-web(WASM 전용 빌드), 워커에서 실행.
// - 자원은 모두 앱 리포 vendor/ocr/ 에 자체 호스팅(외부 요청 0건). 첫 사용 때 Cache API 'ab-ocr-v1' 에 받아 두고,
//   서비스 워커가 vendor/ocr/ 요청을 이 캐시에서 돌려준다(오프라인 동작). APP_VERSION 이 올라가도 지우지 않는다.
// - SDK 의 index.mjs(메인 스레드에 opencv 10MB 를 static import)는 쓰지 않고, SDK 워커 번들과 같은
//   전송 규약(worker-transport-request/response)으로 직접 말한다 → import map·inline 스크립트 불필요.
// - 사진은 워커로 넘겨(ImageBitmap 전송) 기기 안에서만 처리한다. 네트워크로 나가지 않는다.
import { itemsToBoxes } from './ocr-lines.js';

export const OCR_ENGINE = 'paddle';
export const OCR_CACHE = 'ab-ocr-v1'; // 자원 버전이 바뀔 때만 이름을 바꾼다(sw.js 와 같은 값)
const BASE = new URL('../../vendor/ocr/', import.meta.url);

/** 받을 파일 목록(크기 = 바이트, vendor/ocr/README.md 와 같음) */
export const OCR_FILES = [
  { path: 'paddleocr-worker-0.4.2.js', bytes: 11341486, type: 'text/javascript' },
  { path: 'ort/ort-wasm-simd-threaded.mjs', bytes: 24274, type: 'text/javascript' },
  { path: 'ort/ort-wasm-simd-threaded.wasm', bytes: 12361745, type: 'application/wasm' },
  { path: 'models/PP-OCRv5_mobile_det_onnx_infer.tar', bytes: 4843520, type: 'application/x-tar' },
  { path: 'models/korean_PP-OCRv5_mobile_rec_onnx_infer.tar', bytes: 13537280, type: 'application/x-tar' },
];
export const OCR_TOTAL_BYTES = OCR_FILES.reduce((s, f) => s + f.bytes, 0);
export const OCR_TOTAL_MB = Math.round(OCR_TOTAL_BYTES / 1e6); // 화면 표시용(약 42MB)

const url = (p) => new URL(p, BASE).href;

export class OcrError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'OcrError';
    this.code = code;
  }
}

const MSG = {
  unsupported: '이 브라우저는 기기 안 인식을 지원하지 않아요. 붙여넣기를 이용하세요',
  download: '인식 데이터를 받지 못했어요. 네트워크를 확인하고 다시 시도하세요',
  offline: '오프라인에서는 붙여넣기를 이용하세요',
  storage: '저장 공간이 부족해 인식 데이터를 받지 못했어요',
  aborted: '인식을 취소했어요',
  failed: '기기 안 인식 중 오류가 났어요. 다시 시도하거나 붙여넣기를 이용하세요',
};
const err = (code) => new OcrError(code, MSG[code]);

export function isSupported() {
  return typeof Worker === 'function' && typeof caches !== 'undefined' && typeof createImageBitmap === 'function'
    && typeof OffscreenCanvas === 'function' && typeof WebAssembly === 'object';
}

/**
 * 캐시 항목의 크기(바이트). 저장할 때 넣은 content-length 를 먼저 보고, 없으면 본문을 읽어 잰다.
 * (Sprint 3.5 리뷰 🟡-4: 캡티브 포털 HTML 처럼 엉뚱한 내용이 캐시에 남는 것을 막기 위해)
 */
async function cachedSize(res) {
  const n = Number(res.headers.get('content-length'));
  if (Number.isInteger(n) && n > 0) return n;
  try { return (await res.blob()).size; } catch (_) { return -1; }
}

/** 캐시에 크기가 맞는 파일이 있으면 true. 크기가 틀린 항목은 지워서 다시 받게 한다 */
async function hasValid(c, f) {
  const res = await c.match(url(f.path));
  if (!res) return false;
  if ((await cachedSize(res)) === f.bytes) return true;
  try { await c.delete(url(f.path)); } catch (_) { /* 무시 */ }
  return false;
}

/** 모든 파일이 (올바른 크기로) 캐시에 있는지 */
export async function isDownloaded() {
  if (typeof caches === 'undefined') return false;
  try {
    const c = await caches.open(OCR_CACHE);
    for (const f of OCR_FILES) if (!(await hasValid(c, f))) return false;
    return true;
  } catch (_) {
    return false;
  }
}

/**
 * 없는 파일만 받아 캐시에 넣는다. onProgress(받은 바이트, 전체 바이트). signal 로 취소.
 * 중간에 취소·실패하면 받은 파일은 남겨 두고(다음에 이어 받음) 오류를 던진다.
 */
export async function download({ onProgress, signal } = {}) {
  if (!isSupported()) throw err('unsupported');
  const c = await caches.open(OCR_CACHE);
  let done = 0;
  const report = () => { if (onProgress) onProgress(done, OCR_TOTAL_BYTES); };
  for (const f of OCR_FILES) {
    if (await hasValid(c, f)) { done += f.bytes; report(); continue; }
    let res;
    try {
      res = await fetch(url(f.path), { cache: 'no-store', credentials: 'omit', signal });
    } catch (e) {
      if (signal && signal.aborted) throw err('aborted');
      throw err(typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'download');
    }
    if (!res.ok || !res.body) throw err('download');
    const reader = res.body.getReader();
    const parts = [];
    try {
      for (;;) {
        const { done: end, value } = await reader.read();
        if (end) break;
        parts.push(value);
        done += value.byteLength;
        report();
      }
    } catch (e) {
      if (signal && signal.aborted) throw err('aborted');
      throw err('download');
    }
    const blob = new Blob(parts, { type: f.type });
    // 크기가 다르면(캡티브 포털 로그인 페이지, 끊긴 전송 등) 저장하지 않는다 — 다음 시도에서 다시 받음
    if (blob.size !== f.bytes) throw err('download');
    try {
      await c.put(url(f.path), new Response(blob, { headers: { 'content-type': f.type, 'content-length': String(blob.size) } }));
    } catch (e) {
      throw err(e && e.name === 'QuotaExceededError' ? 'storage' : 'download');
    }
  }
  return true;
}

/** 받은 데이터 삭제 (워커도 정리) */
export async function deleteData() {
  disposeEngine();
  if (typeof caches === 'undefined') return false;
  return caches.delete(OCR_CACHE);
}

// ---------- 워커 ----------

function initPayload() {
  const det = { text_det_limit_side_len: 64, text_det_limit_type: 'min', text_det_max_side_limit: 4000, text_det_thresh: 0.3, text_det_box_thresh: 0.6, text_det_unclip_ratio: 1.5, text_rec_score_thresh: 0 };
  return {
    options: {
      pipelineConfig: {
        pipelineName: 'OCR',
        raw: {
          pipeline_name: 'OCR',
          text_type: 'general',
          use_doc_preprocessor: false,
          use_textline_orientation: false,
          SubModules: {
            TextDetection: { module_name: 'text_detection', model_name: 'PP-OCRv5_mobile_det', model_dir: null, limit_side_len: 64, limit_type: 'min', max_side_limit: 4000, thresh: 0.3, box_thresh: 0.6, unclip_ratio: 1.5 },
            TextRecognition: { module_name: 'text_recognition', model_name: 'korean_PP-OCRv5_mobile_rec', model_dir: null, batch_size: 6, score_thresh: 0 },
          },
        },
        warnings: [],
        unsupportedFeatures: [],
        modelSelection: { textDetectionModelName: 'PP-OCRv5_mobile_det', textRecognitionModelName: 'korean_PP-OCRv5_mobile_rec' },
        assets: {
          det: { url: url('models/PP-OCRv5_mobile_det_onnx_infer.tar') },
          rec: { url: url('models/korean_PP-OCRv5_mobile_rec_onnx_infer.tar') },
        },
        runtimeDefaults: det,
        pipelineBatchSize: 1,
        textDetectionBatchSize: 1,
        textRecognitionBatchSize: 6,
      },
      ortOptions: {
        backend: 'wasm', // WebGPU/JSEP 빌드를 쓰지 않는다(WebKit 304810 위험)
        numThreads: 1, // 아이폰은 COOP/COEP 가 없어 단일 스레드
        wasmPaths: { mjs: url('ort/ort-wasm-simd-threaded.mjs'), wasm: url('ort/ort-wasm-simd-threaded.wasm') },
        disableWasmProxy: true,
      },
    },
  };
}

let engine = null; // { worker, pending: Map, nextId, ready: Promise }

function disposeEngine() {
  if (!engine) return;
  const e = engine;
  engine = null;
  try { e.worker.terminate(); } catch (_) { /* 무시 */ }
  for (const p of e.pending.values()) p.reject(err('aborted'));
  e.pending.clear();
}

function request(e, type, payload, transfer = []) {
  return new Promise((resolve, reject) => {
    const id = e.nextId;
    e.nextId += 1;
    e.pending.set(id, { resolve, reject });
    e.worker.postMessage({ kind: 'worker-transport-request', type, payload, requestId: id }, transfer);
  });
}

function startEngine() {
  if (engine) return engine;
  const worker = new Worker(new URL('./ocr-worker.js', import.meta.url), { type: 'module' });
  const e = { worker, pending: new Map(), nextId: 1, ready: null };
  worker.onmessage = (ev) => {
    const m = ev.data;
    if (!m || m.kind !== 'worker-transport-response') return;
    const p = e.pending.get(m.requestId);
    if (!p) return;
    e.pending.delete(m.requestId);
    if (m.status === 'success') p.resolve(m.payload);
    else {
      console.warn('[ocr] 워커 오류', m.error && m.error.name); // 내용(인식 텍스트) 은 로그에 남기지 않는다
      p.reject(err('failed'));
    }
  };
  worker.onerror = (ev) => {
    if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
    console.warn('[ocr] 워커를 시작하지 못했어요');
    for (const p of e.pending.values()) p.reject(err('failed'));
    e.pending.clear();
    if (engine === e) disposeEngine();
  };
  e.ready = request(e, 'init', initPayload());
  e.ready.catch(() => { if (engine === e) disposeEngine(); });
  engine = e;
  return e;
}

/**
 * 사진 1장 인식 → 글자 상자 [{ text, x, y, w, h, score }]
 * source: ImageBitmap(전송되어 이 함수가 소유권을 가짐). signal 로 취소하면 워커를 종료한다(다음 호출 때 다시 시작).
 */
export async function recognize(source, { signal } = {}) {
  const drop = () => { if (source && typeof source.close === 'function') { try { source.close(); } catch (_) { /* 무시 */ } } };
  if (!isSupported()) { drop(); throw err('unsupported'); }
  if (signal && signal.aborted) { drop(); throw err('aborted'); }
  const e = startEngine();
  const onAbort = () => { if (engine === e) disposeEngine(); };
  if (signal) signal.addEventListener('abort', onAbort, { once: true });
  let sent = false;
  try {
    await e.ready;
    sent = true; // 이 뒤로는 ImageBitmap 소유권이 워커로 넘어간다
    const res = await request(e, 'predict', { sources: [{ kind: 'imageBitmap', imageBitmap: source }], params: {} }, [source]);
    const items = Array.isArray(res) && res[0] && Array.isArray(res[0].items) ? res[0].items : [];
    return itemsToBoxes(items);
  } catch (x) {
    // init 실패·취소로 워커에 넘기지 못한 사진은 여기서 메모리를 돌려준다(Sprint 3.5 리뷰 🟢-7)
    if (!sent) drop();
    if (signal && signal.aborted) throw err('aborted');
    throw x instanceof OcrError ? x : err('failed');
  } finally {
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

/** 화면을 떠나거나 메모리를 돌려줄 때 */
export function releaseEngine() {
  disposeEngine();
}
