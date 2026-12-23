# vendor/ocr — 기기 안 OCR 자원 (Sprint 3.5, B-035)

사진 속 글자를 **기기 안에서** 읽기 위한 오픈소스 파일이다. 외부 CDN 을 런타임에 쓰지 않도록 원본을 그대로(수정 없이) 받아 자체 호스팅한다.
앱 첫 화면·서비스 워커 precache 에는 들어가지 않고, 사용자가 처음 사진 인식을 할 때 `src/import/ocr-local.js` 가 Cache API `ab-ocr-v1` 에 받아 둔다(합계 42,108,305 바이트 ≈ 42MB).
개인 데이터·키는 없다. 받은 날짜: 2026-12-21, `curl` 로 받음(node/npm 없음).

| 파일 | 크기(바이트) | SHA-256 | 출처 URL | 버전 | 라이선스 |
|---|---|---|---|---|---|
| `paddleocr-worker-0.4.2.js` | 11,341,486 | `477db3f009c118823a5f9ebe15f1e96c1c464165715ba28a9884290f61addf52` | https://cdn.jsdelivr.net/npm/@paddleocr/paddleocr-js@0.4.2/dist/assets/worker-entry-C9UNuyOJ.js (이름만 바꿈) | @paddleocr/paddleocr-js 0.4.2 | Apache-2.0 (번들 안: onnxruntime-web 1.24.3 MIT, @techstark/opencv-js 4.x Apache-2.0, clipper-lib 6.4.2 BSL-1.0, js-yaml 4 MIT) |
| `ort/ort-wasm-simd-threaded.mjs` | 24,274 | `5687566b1bc1c8cf628d76c2ddb16b2a3b81a7997273d4666564880495088e57` | https://cdn.jsdelivr.net/npm/onnxruntime-web@1.24.3/dist/ort-wasm-simd-threaded.mjs | onnxruntime-web 1.24.3 (**WASM 전용 빌드**, JSEP/WebGPU/ASYNCIFY 아님) | MIT |
| `ort/ort-wasm-simd-threaded.wasm` | 12,361,745 | `be0e129949062ad50290ef94683fac8be5bb6156f709e030b7a5f1661a2f6c17` | https://cdn.jsdelivr.net/npm/onnxruntime-web@1.24.3/dist/ort-wasm-simd-threaded.wasm | onnxruntime-web 1.24.3 | MIT |
| `models/PP-OCRv5_mobile_det_onnx_infer.tar` | 4,843,520 | `781056046c9ed77a15c94681605db6a0f62317c2e9cce6931c71da2478d4bc30` | https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0/PP-OCRv5_mobile_det_onnx_infer.tar | PP-OCRv5 mobile det | Apache-2.0 |
| `models/korean_PP-OCRv5_mobile_rec_onnx_infer.tar` | 13,537,280 | `568ed8b43a260adc9f484d92105e425ea8cddf8ce16940c177bc12864cfb0eb0` | https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0/korean_PP-OCRv5_mobile_rec_onnx_infer.tar | PP-OCRv5 mobile rec (한국어) | Apache-2.0 |
| `LICENSE-onnxruntime.txt` | — | — | https://raw.githubusercontent.com/microsoft/onnxruntime/v1.24.3/LICENSE | — | MIT 원문 |
| `LICENSE-paddleocr.txt` | — | — | https://raw.githubusercontent.com/PaddlePaddle/PaddleOCR/main/LICENSE | — | Apache-2.0 원문 |

## 고지
- PaddleOCR, PaddleOCR.js, PP-OCRv5 모델: Copyright PaddlePaddle Authors. Apache License 2.0 (`LICENSE-paddleocr.txt`).
- ONNX Runtime Web: Copyright (c) Microsoft Corporation. MIT License (`LICENSE-onnxruntime.txt`).
- OpenCV.js(@techstark/opencv-js): Apache License 2.0. Clipper(clipper-lib): Boost Software License 1.0. js-yaml: MIT. — 위 워커 번들 안에 원 배포본 그대로 포함되어 있다.
- 파일 내용은 수정하지 않았다(SHA-256 로 확인). 모델 tar 는 SDK 가 요구하는 비압축 ustar 원본 그대로다.

## 쓰는 방법 (앱 코드)
- `src/import/ocr-local.js` 가 SDK 의 `index.mjs` 대신 워커 번들과 같은 전송 규약으로 직접 말한다 → 메인 스레드에 opencv(약 10MB)를 싣지 않고, import map·inline 스크립트도 필요 없다.
- 워커 진입점은 `src/import/ocr-worker.js`(모듈 워커) → `ocr-quiet.js`(onnxruntime 그래프 경고만 콘솔에서 거름) → 이 폴더의 번들.
- ORT 옵션: `backend: 'wasm'`, `numThreads: 1`, `wasmPaths: { mjs, wasm }` 를 이 폴더로 지정(jsDelivr 폴백 차단).

## 갱신 절차
1. 새 버전을 같은 URL 형식으로 `curl` 로 받는다 → 크기·SHA-256 을 이 표에 적는다.
2. `src/import/ocr-local.js` 의 `OCR_FILES`(경로·바이트) 를 고치고, **`OCR_CACHE` 와 `sw.js` 의 `OCR_CACHE` 이름을 함께 올린다**(예: `ab-ocr-v2`) → 옛 캐시는 서비스 워커 activate 때 지워진다.
3. 파일마다 100MB 미만(GitHub 제한), 합계 50MB 이하를 지킨다.
