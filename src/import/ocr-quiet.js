// 기기 안 OCR 워커 전용: onnxruntime 의 모델 그래프 경고('[W:onnxruntime …] Removing initializer …')만 콘솔에서 거른다.
// ocr-worker.js 가 PaddleOCR 번들보다 먼저 import 한다(ES 모듈은 import 순서대로 실행).
const isOrtWarning = (args) => args.length > 0 && typeof args[0] === 'string' && args[0].includes('[W:onnxruntime');
for (const k of ['error', 'warn', 'log']) {
  const orig = console[k].bind(console);
  console[k] = (...args) => { if (!isOrtWarning(args)) orig(...args); };
}
