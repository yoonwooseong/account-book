// B-035 기기 안 OCR 워커 진입점(모듈 워커). PaddleOCR.js 워커 번들(vendor/ocr, 원본 그대로)을 싣는다.
// 먼저 ocr-quiet.js 로 onnxruntime 경고(W)만 거르고, 오류(E)·다른 메시지는 그대로 둔다. 인식 텍스트는 로그로 남기지 않는다.
import './ocr-quiet.js';
import '../../vendor/ocr/paddleocr-worker-0.4.2.js';
