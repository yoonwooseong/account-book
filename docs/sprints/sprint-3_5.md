# Sprint 3.5 — 사진만 올리면 자동 인식 (무료 AI + 기기 안 OCR)

- 작성: 기획(planner) · 2026-12-21 · 긴급 스파이크 스프린트
- **목표(1줄)**: 영수증·토스 캡쳐·카드 문자 캡쳐를 찍거나 고르면, **복사 없이** 무료 AI(Groq) 또는 기기 안 OCR 이 내역을 읽어 기존 검토 화면에 후보로 띄운다.
- 포함 백로그: **B-034, B-035, B-036**
- 근거: [import-research — 무료 자동 인식 (Sprint 3.5)](../import-research.md#무료-자동-인식-sprint-35). 상태: decisions.md 에 **제안**으로 기록, 사용자 확인 전에는 아래 기본값으로 진행한다.
- 선행 조건: Sprint 3(파서·검토 화면·Claude BYOK·카메라 버튼) 완료.
- 범위 밖(하지 말 것): Gemini·Mistral·OpenRouter 연동(B-037, 사용자 확인 대기), Transformers.js VLM, Chrome Prompt API, 여러 사진 한 요청 묶기, 영수증 품목 분리, 반복 거래(B-013), 거래 스키마 변경, Claude 경로 동작 변경.
- 배포: `APP_VERSION` → **0.4.0**
- 스키마: 거래·월 파일·settings 는 바꾸지 않는다(schemaVersion 1 유지). 기기 전용 `ab:v1:device.ai` 에 필드만 추가한다(아래 B-036). data-schema §7 갱신.

## 공통 데이터 흐름
```
사진 → image.js prepareImage (기존: 긴 변 1568px, JPEG 0.85, EXIF 제거)
  → 인식 방식 결정(B-036)
      ├ groq   (B-034) → JSON 스키마 응답 → claude.js toCandidates 로 재검증 ┐
      ├ claude (기존)  → 변경 없음                                          ├→ review.js → 검토 화면 → 일괄 저장
      └ local  (B-035) → 글자 상자 → 줄 재구성 → parser.js parsePaste ────────┘
```
- 결과는 **바로 저장하지 않는다.** 항상 Sprint 3 의 검토 화면(B-012)을 거친다. 저장되는 거래는 `source: "paste"`, `importKey` 규칙 그대로다.

---

## 0. 사전 검증 (메인 세션, 개발 시작 전 · 사용자 전역 규칙)
메인 세션이 실제로 호출해서 결과를 import-research 의 "메인 세션 실측 결과" 칸에 적는다. 키 값은 적지 않는다.
- [x] Groq CORS: `OPTIONS https://api.groq.com/openai/v1/chat/completions` 에 `Origin: https://yoonwooseong.github.io`, `Access-Control-Request-Method: POST`, `Access-Control-Request-Headers: authorization,content-type` → `access-control-allow-origin` 이 `*` 또는 해당 출처인지, `allow-headers` 에 `authorization` 이 있는지. 키 없는 `POST` 의 401 응답에도 ACAO 가 붙는지(브라우저가 오류 코드를 읽을 수 있는지). `access-control-expose-headers` 에 `x-ratelimit-*`·`retry-after` 가 있는지. — 메인 세션 실측 통과(import-research "메인 세션 실측 결과"). expose-headers 없음 → 429 는 상태코드로만 처리, retry-after 를 못 읽으면 5초 대기
- [⏳] Groq 키를 받은 경우: `GET https://api.groq.com/openai/v1/models` 에 `qwen/qwen3.8-27b` 가 있는지, 가상 캡쳐 1장으로 `strict` json_schema 요청이 200 이고 `choices[0].message.content` 가 스키마 JSON 인지, `usage`, 응답 헤더 `x-ratelimit-limit-requests`/`-tokens` 값(무료 플랜 실제 한도), `reasoning_effort: "none"` 허용 여부. — **키 수령 후 확인**. 모델 ID 는 설정에서 바꿀 수 있고, 연결 테스트가 목록에 없으면 안내. `reasoning_effort:"none"` 이 400 으로 거절되면 그 필드 없이 1회 다시 보낸다
- [x] PaddleOCR 자원 내려받기 가능: `HEAD https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0/PP-OCRv5_mobile_det_onnx_infer.tar`, `.../korean_PP-OCRv5_mobile_rec_onnx_infer.tar` → 200, 크기 기록. jsDelivr `@paddleocr/paddleocr-js@0.4.2`, `onnxruntime-web`(SDK 가 기본으로 쓰는 1.24.3) dist 파일 크기 기록. — 메인 세션 200 확인 + 개발자가 실제로 받음(det 4,843,520 B, kor rec 13,537,280 B, ORT WASM 전용 12,361,745 B, SDK 워커 번들 11,341,486 B)
- **판정**: Groq CORS 가 막히면 B-034 는 하지 않고(백로그로 되돌림) B-035 가 기본 경로가 된다. 그래도 이 스프린트는 성립한다.

---

## B-034 Groq 무료 비전 인식 (BYOK) (M)
**요청·응답** (`src/import/groq.js` 새 파일, 순수 함수 + fetch 주입 — claude.js 와 같은 구조)
- [x] `POST https://api.groq.com/openai/v1/chat/completions`, 헤더 `Authorization: Bearer <키>`, `content-type: application/json`. fetch 옵션은 claude.js 와 같다(`cache:'no-store'`, `credentials:'omit'`, `referrerPolicy:'no-referrer'`). 키는 이 도메인 요청에만 붙는다.
- [x] 본문: `model`(기본 `qwen/qwen3.8-27b`, 코드 상수 1곳), `messages:[{role:"user", content:[{type:"text", text: buildPrompt(...)}, {type:"image_url", image_url:{url:"data:image/jpeg;base64,…"}}]}]`, `response_format:{type:"json_schema", json_schema:{name:"transactions", strict:true, schema: buildSchema(...)}}`, `max_completion_tokens` 4096, `reasoning_effort`(사전 검증 결과에 따라 `"none"` 또는 `"low"`, 상수). 지시문·스키마는 **claude.js 의 `buildPrompt`/`buildSchema` 를 그대로 재사용**한다(복사 금지, import 또는 공용 모듈로 이동. Claude 요청 결과가 바이트 단위로 같아야 한다 — 기존 claude 테스트 62건 통과). — `src/import/groq.js`. 지시문·스키마는 claude.js 를 import(복사 없음), claude 테스트 62건 그대로 통과. `reasoning_effort` 상수 `"none"`(⏳ 키로 확인)
- [x] 응답: `choices[0].finish_reason === "stop"` 일 때만 `message.content` 를 JSON 파싱한다. `"length"` → "내역이 너무 많아요, 나눠서 올려주세요". 파싱 결과는 **claude.js `toCandidates` 로 재검증**한다(금액 1 이상 정수, 실제 날짜, 카테고리 id, 실패 필드는 비우고 `uncertain`).
- [⏳] 세로로 긴 이미지(세로/가로 > 1.8, 예: 토스 캡쳐)는 사전 검증에서 글씨가 뭉개지면 **위·아래 2조각(겹침 10%)** 으로 잘라 한 요청에 2장으로 보낸다(Groq 요청당 최대 3장). 겹친 부분의 같은 거래는 기존 중복 판정으로 `중복 의심` 이 붙는다. — 사전 검증에서 뭉개지지 않으면 이 항목은 "불필요"로 체크하고 이유를 적는다. — 키가 없어 "뭉개짐" 사전 검증을 못 함 → 이번엔 자르지 않고 1장 그대로 보낸다. 키 수령 후 토스 캡쳐로 확인해 필요하면 구현(backlog 개발자 제안)
- [x] 오류 매핑(키·본문 미포함 문구): (429: 1회 재시도 → 또 429 면 한도 문구 + [기기 안에서 인식]. 5xx·네트워크도 같은 버튼. 404/400 `model_not_found` → 모델 안내)
  - 401 → "Groq 키가 올바르지 않거나 삭제됐어요"
  - 403 → "이 키로는 요청할 수 없어요(지역·권한 확인)"
  - 413/400 → "이미지를 처리하지 못했어요(크기·형식 확인)"
  - 429 → `retry-after`(읽을 수 있으면, 최대 20초)만큼 기다렸다 **1회 재시도**, 또 429 면 "오늘 무료 한도를 다 썼거나 요청이 많아요" + **[기기 안에서 인식] 버튼**(B-035)
  - 5xx·네트워크·CORS 실패 → "Groq 에 연결하지 못했어요" + [기기 안에서 인식] 버튼
- [x] 비용 표시: "무료(Groq 무료 플랜) · 입력 n · 출력 n 토큰". 원화 금액은 표시하지 않는다.
- [x] 연결 테스트: `GET /openai/v1/models` 로 키 확인 + 목록에 설정 모델이 있는지 확인. 없으면 "이 모델이 내려갔어요. 설정에서 다른 비전 모델 ID 를 넣어 주세요".
- [x] CSP `connect-src` 에 `https://api.groq.com` 만 추가한다.
- [x] 단위 테스트(jsc, fetch 목): 요청 본문·헤더, `finish_reason` 분기, 401/403/413/429(재시도 1회)/5xx/네트워크, 스키마 밖 값 재검증, 키가 오류 메시지·로그에 없음. — scratchpad `groqtest.mjs` 61건 통과(device.ai 확장·키 비노출 포함)
- [⏳] 실측(키 수령 후): 가상 캡쳐 3장(토스 8건+ 이체·카드대금 포함, 영수증 1장, 카드 문자 캡쳐 취소 포함)에서 결과가 import-research **유형별 처리 기준 표**와 일치하고, **금액·날짜·가맹점 모두 맞은 행 ≥ 90%**, 잔액을 금액으로 쓴 행 0건. 결과를 리뷰 문서에 적는다. 키를 못 받으면 ⏳ 로 남긴다. — Groq 키 수령 후. 가상 캡쳐 3장(`docs/samples/images/`)과 기대값(`expected.json`)은 준비됨

## B-035 기기 안 OCR 폴백 (M, 스파이크 게이트 포함)
**0. 스파이크 게이트(반나절 상한)** — 결과를 이 문서 하단 "스파이크 기록"에 적는다.
- [x] 후보 A: `@paddleocr/paddleocr-js` 0.4.2 + `PP-OCRv5_mobile_det` + `korean_PP-OCRv5_mobile_rec`(모델 이름·URL 직접 지정), onnxruntime-web **WASM 전용 빌드**(WebGPU/JSEP 빌드 쓰지 않음), `numThreads: 1`, `worker: true`. bare import 는 `index.html` 의 **import map** 으로 `vendor/ocr/` 파일에 연결한다. — 채택. 단, import map 대신 SDK 워커 번들과 직접 통신(아래 스파이크 기록)
- [x] 통과 기준(모두 만족해야 A 채택): — 1·2·3 데스크톱 통과, 아이폰 실기기 ⏳
  1. 빌드·npm 없이 `vendor/ocr/` 정적 파일만으로 동작(파일마다 < 100MB, 합계 ≤ 50MB)
  2. 가상 토스 캡쳐(1179×2556)에서 한글 글자 정확도가 눈으로 봐서 ≥ 90%, 금액 숫자 100%
  3. 데스크톱 Safari·Chrome 에서 1장 ≤ 10초(모델 받은 뒤), 아이폰 실기기가 가능하면 1장 ≤ 20초 + **3장 연속 처리 중 탭 종료 없음**(WebKit 304810 위험)
- [x] 실패 시 후보 B: **Tesseract.js 7.0.0 + `kor`(4.0.0_best_int, 약 1.6MB)**, `workerPath`/`corePath`/`langPath` 를 `vendor/ocr/` 로 지정(코어 4종 모두 둠). 같은 기준 2·3 으로 재고, 결과를 기록한다. 둘 다 실패하면 B-035 는 "기기 안 인식 불가"로 닫고 라이브 텍스트 안내(Sprint 3 경로)를 유지한다. — **불필요**(A 통과). Tesseract 자원은 받지 않았다

**1. 구현** (`src/import/ocr-local.js` + `src/import/ocr-lines.js`)
- [x] 자원은 모두 **자체 호스팅**(`vendor/ocr/`): 외부 CDN·Baidu BOS·jsDelivr 런타임 요청 0건. `vendor/ocr/README.md` 에 각 파일의 출처 URL, 버전, SHA-256, 라이선스(Apache-2.0/MIT 고지)를 적는다. 개발자는 node 없이 `curl` 로 받는다. — `vendor/ocr/README.md`(출처·버전·SHA-256·라이선스). 인식 중 외부 요청 0건(서버 로그로 확인)
- [x] **지연 로딩**: 앱 첫 화면·서비스 워커 precache 에 넣지 않는다. 처음 "기기 안에서 인식"을 쓸 때 "처음 한 번 약 NN MB 를 받아요(이후엔 바로 돼요)" 확인을 띄운다(NN 은 실제 합계). `navigator.connection` 을 읽을 수 있고 셀룰러면 한 번 더 경고한다. 진행률(%)과 취소 버튼이 있다. — **사용자 추가 지시(편하게 쓰기)로 변경**: 확인 창 없이 첫 사진 때 자동으로 받는다(진행률 %·취소). `navigator.connection` 이 셀룰러면 1회만 확인. 사진 화면에 "처음 한 번 약 42MB" 를 미리 적어 둔다. 설정에 "지금 받기"도 있다
- [x] 받은 파일은 Cache API 의 **별도 캐시**(`ab-ocr-v1`)에 둔다. `APP_VERSION` 이 올라가도 지우지 않고, OCR 자원 버전이 바뀔 때만 캐시 이름을 바꾼다. 설정에 "기기 안 인식 데이터 삭제(NN MB)" 버튼이 있다.
- [x] OCR 은 **워커에서** 돈다(UI 멈춤 없음). 진행 상태 `인식 중… 2/3` 과 취소(워커 terminate)가 있다. 사진은 기기 밖으로 나가지 않는다(네트워크 탭에서 인식 중 요청 0건). — 진행 "기기 안에서 읽는 중… 2/3", 취소 = 워커 terminate, 묶음이 끝나면 워커 종료(메모리 반환)
- [x] **줄 재구성 순수 함수**(`ocr-lines.js`, DOM 없음, jsc 테스트): 글자 상자 `[{text, x, y, w, h}]` → 세로로 50% 이상 겹치는 상자를 한 줄로 묶고, 줄 안에서는 x 순서로 공백 1칸을 넣어 잇고, 줄은 y 순서로 `\n` 으로 잇는다. 테스트: 토스 행(왼쪽 가맹점, 오른쪽 `-4,500원`, 아래 작은 잔액) → `스타벅스 -4,500원` 한 줄 + 잔액 별도 줄, 기울어진 영수증 줄(높이 차 30% 이내) 1줄 유지, 빈 입력 → 빈 문자열. — `ocrlinetest.mjs` 16건 통과(파서 OCR 보강 포함). 큰 세로 간격은 빈 줄로 문단을 나눈다(문자 말풍선 분리)
- [x] 결과 텍스트 → **기존 `parsePaste(text, { today, memberNames })`** → 후보[] → 기존 검토 화면. 인식 못 한 줄은 Sprint 3 와 같이 "인식 못 한 줄 n개"로 보인다.
- [x] 파서 보강(필요한 만큼만): OCR 특유 형태 — 숫자 앞 띄어쓰기 빠짐(`표는12,000원`), 가맹점과 금액이 한 줄(`스타벅스 -4,500원`), `원` 이 `윈`/`웬` 으로 읽힘 — 을 처리한다. **기존 paste-samples 테스트 결과(≥ 90%, 라벨 없는 금액 오류 0, 잔액 오사용 0)가 떨어지지 않아야 한다.** — `스타벅스 -4,500원` 한 줄 분리, `체크카드 1,234,560원` 잔액 줄 무시, 숫자 뒤 `윈/웬`→`원`. paste-samples 32/32(100%)·라벨 없는 금액 오류 0·잔액 오사용 0 유지
- [x] 가상 캡쳐 이미지 3장을 `docs/samples/images/` 에 만든다(HTML 목업을 헤드리스 Chrome 으로 캡쳐, **실데이터·실명·실번호 금지**). 이 3장으로 기기 안 인식 → 파서 결과: 토스 금액·날짜·가맹점 모두 맞은 행 ≥ 80%, **잔액을 금액으로 쓴 행 0건**, 영수증 합계 정답, 금액이 틀렸는데 라벨이 없는 행 0건. — python3(PIL)로 글자를 렌더링해 생성(`toss.png` 1179×2556, `receipt.jpg` 1.2° 기울임, `card_sms.png` 취소 포함). 결과: 토스 8/9(88.9%), 영수증 합계 정답, 문자 3/3, 전체 12/13(92.3%), 잔액 오사용 0, 라벨 없는 금액 오류 0
- [x] CSP: `script-src` 에 `'wasm-unsafe-eval'` 추가, `worker-src 'self'`(blob 이 필요하면 사유 기록). `connect-src` 에 외부 도메인 추가 없음. — `script-src 'self' 'wasm-unsafe-eval'`, `worker-src 'self'`(blob 불필요). connect-src 추가는 api.groq.com 뿐

## B-036 인식 방식 선택 · 자동 전환 · 동의 (S)
- [x] 설정 > **사진 자동 인식** 섹션(기존 "AI 사진 인식" 섹션을 확장):
  - 방식: **자동(기본)** / Groq 무료 AI / Claude(유료) / 기기 안에서만
  - Groq: 키 입력(`type=password`, 저장 후 `gsk_…abcd` 마스킹), 모델 ID(기본 `qwen/qwen3.8-27b`), 연결 테스트, 키 삭제
  - Claude: 기존 그대로
  - 기기 안 인식: 상태(받음/안 받음, 용량), 데이터 삭제
- [x] **자동**의 순서: ① Groq(키 + 동의 + 온라인) → ② Claude(키 + 동의 + 온라인) → ③ 기기 안 인식(받아 둔 경우 바로, 아니면 다운로드 확인) → ④ 라이브 텍스트 안내(Sprint 3). ①·② 가 오류나면 자동으로 넘어가지 않고 **[기기 안에서 인식] 버튼**을 보여 준다(사진이 다른 곳으로 가는 일을 사용자가 고르게). — AI 오류 시 자동 전환 없이 [기기 안에서 인식] 1탭
- [x] Groq 처음 켤 때 **동의 화면**: "선택한 사진이 Groq(미국) 서버로 전송돼 인식됩니다. 기본 설정에서는 저장되지 않지만, 장애·남용 조사 때 최대 30일 기록될 수 있어요. Groq 콘솔 > Data Controls 에서 'Zero Data Retention' 을 켜 두세요. 계좌·카드번호가 보이면 가린 뒤 올리세요. 무료 플랜은 요금이 나가지 않아요." 동의 시각을 `device.ai.groq.consentAt` 에 둔다. — Groq 키를 처음 저장할 때 확인 창
- [x] 도움말: Groq 키 발급(console.groq.com → API Keys, 카드 등록 불필요), Data Controls ZDR 켜기, 유출 의심 시 키 삭제. 두 번째 기기는 각자 직접 붙여넣는다(전달 기능 없음).
- [x] 키 보관 규칙은 GitHub 토큰·Claude 키와 같다(B-007): `ab:v1:device` 에만, 백업 파일·데이터 리포·로그·URL·오류 메시지에 없음.
- [x] data-schema §7: `ai` 에 `mode: "auto"|"groq"|"claude"|"local"`(기본 `auto`), `groq: { apiKey, model, consentAt }`, `local: { engine: "paddle"|"tesseract"|null, downloadedAt, bytes }` 를 추가한다. 기존 `enabled`/`apiKey`/`model`/`consentAt` 은 **Claude 설정으로 그대로 둔다**(구버전 호환, 마이그레이션 없음). 알 수 없는 `mode` 는 `auto` 로 보정.
- [x] 진입점은 Sprint 3 그대로(＋ 시트 `📷 카메라로 찍기`, 불러오기 > 사진으로 올리기). 결과 화면 상단에 **어떤 방식으로 인식했는지** 한 줄 표시: "Groq 무료 AI로 인식" / "기기 안에서 인식(사진이 밖으로 나가지 않았어요)". — 불러오기 화면은 "사진으로 자동 입력"을 맨 위로, 붙여넣기는 아래로. 라이브 텍스트 복사 안내는 자동 인식이 불가능할 때만(최후 폴백) 사진과 함께 보인다
- [x] 오프라인: 기기 안 인식을 받아 둔 경우 오프라인에서도 사진 인식이 된다. 안 받아 둔 경우 "오프라인에서는 붙여넣기를 이용하세요"(기존 문구). — 기기 안 데이터를 받아 둔 뒤 서버를 끈 상태에서도 인식됨(헤드리스 Chrome 확인)

---

## 공통 Definition of Done (CLAUDE.md)
- [x] 위 AC 충족(⏳ 표시는 키·실기기 대기 사유를 적고 남김), 스파이크 기록 작성
- [x] 기존 테스트(parser·review·claude·rulemerge) 모두 통과 + 새 테스트(groq, ocr-lines)
- [ ] 리뷰 🔴 0개 (리뷰 전)
- [x] 375px·1280px 레이아웃 깨짐 없음, 콘솔 에러·CSP 위반 없음 — 헤드리스 Chrome 375·1280 캡쳐 확인. onnxruntime 그래프 경고는 워커에서 걸러 콘솔 오류 0
- [x] Groq 키·Claude 키·GitHub 토큰·실데이터가 코드·앱 리포·샘플·로그에 없음. `vendor/ocr/` 는 공개 리포에 올려도 되는 오픈소스 파일과 라이선스 고지뿐
- [x] `APP_VERSION` **0.4.0**, data-schema §7 갱신

## 가정
- H1. 부부가 Groq 키 1개를 같이 쓰거나 각자 써도 된다. 한도는 계정(조직) 단위라 같이 쓰면 한도도 나눠 쓴다.
- H2. 무료 한도는 제3자 관측(분당 약 1~2장, 하루 약 40장 토큰 기준)으로 충분하다고 본다. 실제 값은 사전 검증의 응답 헤더로 갱신한다.
- H3. Groq Preview 모델은 바뀔 수 있다 → 모델 ID 를 설정에서 바꿀 수 있게 하고, 코드 상수 1곳에 둔다.
- H4. 기기 안 인식의 정확도는 AI 보다 낮을 수 있고, 그래서 결과를 반드시 검토 화면에서 확인한다.
- H5. Gemini 무료 티어는 약관(개인정보 제출 금지·사람 검토) 때문에 넣지 않는다(사용자 확인 Q2).

## 스파이크 기록
- **채택 엔진: 후보 A** — PaddleOCR.js 0.4.2 워커 번들 + PP-OCRv5_mobile_det + korean_PP-OCRv5_mobile_rec + onnxruntime-web 1.24.3 **WASM 전용 빌드**, numThreads 1. 후보 B(Tesseract)는 A 가 통과해 시험하지 않았다.
- 파일(모두 `vendor/ocr/`, 원본 그대로): 워커 번들 11.34MB, ORT `ort-wasm-simd-threaded.mjs` 0.02MB + `.wasm` 12.36MB, det tar 4.84MB, kor rec tar 13.54MB → **합계 42,108,305 B ≈ 42MB**(기준 ≤ 50MB, 파일당 < 100MB 통과).
- **import map 을 쓰지 않은 이유**: SDK `index.mjs` 가 메인 스레드에 opencv(약 10MB)·clipper·js-yaml 을 static import 하고, inline import map 은 CSP 해시가 필요하다. 대신 SDK 의 워커 번들(자체 완결, bare import 없음)과 같은 전송 규약(`worker-transport-request/response`, `init`→`predict`)으로 `src/import/ocr-local.js` 가 직접 말한다. init 설정은 SDK `resolvePaddleOCROptions` 결과를 헤드리스 Chrome 에서 한 번 뽑아 그대로 옮겼다. 번들 안 ORT 는 기본으로 JSEP 파일을 찾지만 `wasmPaths: { mjs, wasm }` 로 **비 JSEP WASM 전용 파일**을 지정해 동작 확인.
- 1장 처리 시간(모델 받은 뒤 · 1179×2556 토스 / 영수증 / 문자): **데스크톱 Chrome(헤드리스) 3.2~3.8s / 2.2s / 2.1s**, **데스크톱 Safari 26.3: 3.2~4.2s / 2.2s / 2.1s**(첫 장은 초기화 포함). Safari 6장 연속 처리 중 탭 종료·오류 없음. 앱 전체 흐름(42MB 받기 포함, 로컬 서버) 4.5초, 받은 뒤 네트워크 없이 1.3초.
- 정확도(눈으로): 한글 음절 오류 1자(`스타벅스 경 강남역점` — 글자 하나 끼어듦), `POS`→`P0S`, 일부 띄어쓰기 누락(`GS25역삼점`, `12/1912:30김밥천국`). **금액 숫자 100%**, 글자 정확도 ≥ 99%.
- 파서까지 통과율: 토스 8/9, 영수증 1/1(합계 16,300), 문자 3/3(취소 라벨 포함) → **12/13 = 92.3%**, 잔액을 금액으로 쓴 행 0, 금액 틀렸는데 라벨 없는 행 0. Chrome·Safari 결과 같음.
- 메모리·아이폰: **⏳ 실기기 미확인**(1장 ≤ 20초, 3장 연속 탭 종료 없음). 완화: WASM 전용 빌드·단일 스레드·묶음마다 워커 종료·OCR 입력 긴 변 2600px 제한.
- CSP 메모: 문서에는 `'wasm-unsafe-eval'`·`worker-src 'self'` 추가. 워커는 같은 출처 URL 스크립트라 문서 CSP 가 아니라 워커 응답 헤더의 CSP 를 따른다(GitHub Pages 는 없음). opencv.js(embind)가 워커 안에서 `new Function` 을 쓰므로, 나중에 서버 CSP 헤더를 붙이게 되면 워커에 `unsafe-eval` 이 필요하다.

## 탭 수 (카메라 버튼 → 저장, 사용자 지시 '편하게 쓰기')
| 시나리오 | 탭 순서 | 탭 수 |
|---|---|---|
| 영수증 촬영 (불러오기 탭에서) | 📷 카메라로 찍기 → 셔터 → 사진 사용 → (자동 인식, 진행 표시만) → **n건 저장** | **4** |
| 영수증 촬영 (다른 화면에서 ＋) | ＋ → 📷 카메라로 찍기 → 셔터 → 사진 사용 → **n건 저장** | **5** |
| 토스·문자 캡쳐 (앨범) | 불러오기 → 사진·캡쳐 고르기 → 캡쳐 선택 → 추가 → **n건 저장** | **5** |
| 첫 사용(기기 안 데이터 받기) | 위와 같음(자동으로 받음). 셀룰러로 확인되는 브라우저(안드로이드 Chrome 등)에서만 확인 1탭 | +0 (셀룰러 +1) |
| Groq 오류(한도 등) | 오류 안내의 [기기 안에서 인식] 1탭 | +1 |
| AI 결과 이상·0건·토큰 초과·400/413 (리뷰 🟡-1) | 오류 종류와 상관없이 [기기 안에서 인식] 1탭 | +1 |
| 여러 장 중 일부 실패·한도 (리뷰 🟡-2) | 검토 화면의 [남은 n장 기기 안에서 인식] 1탭 → 지금 목록 뒤에 이어 붙임 | +1 |
| 첫 다운로드 실패 (리뷰 🟡-3) | [다시 시도] 1탭 → 받은 데까지 이어 받고 같은 사진으로 바로 인식 | +1 |
| 확인 필요 행(이체·카드대금·취소·중복·판독 애매) | 행마다 체크 1탭(필요하면 수정) | +행 수 |
| 참고: Sprint 3 (AI 키 없음) | 카메라 → 셔터 → 사진 사용 → 글자 길게 누르기 → 모두 선택 → 복사 → 붙여넣기 → 분석하기 → 저장 | 9+ |
- 탭을 줄인 기본값: 방식 '자동'(묻지 않음), 추천 카테고리·이 기기 사용자 미리 선택, 정상 행 기본 체크, 저장 후 "n건 저장했어요" 토스트 + 그 달 내역으로 이동.
- 한 번만 하는 설정(선택): 설정 > 사진 자동 인식에 Groq 키 붙여넣기 → 키 저장 → 동의 확인.

## 개발 중 발견·수정
- Sprint 3 검토 화면의 **"n건 저장" 버튼에 클릭 핸들러가 연결돼 있지 않던 버그**(눌러도 아무 일 없음)를 고쳤다(`saveBtn.addEventListener('click', onSave)`). 헤드리스 Chrome 에서 저장 → 토스트 → 내역 이동까지 확인.

## 회고
- (스프린트 종료 후 작성)

## 사용자 확인 필요
1. **Groq 무료 키 발급과 전송 동의** — console.groq.com 에서 무료 키(카드 불필요)를 만들어 주실 수 있나요? 사진이 Groq(미국) 서버로 가고 기본 설정에서는 저장되지 않습니다. *기본값: 발급 + Data Controls 에서 ZDR 켜기. 키가 없으면 기기 안 인식만 쓰고, Groq 는 키를 받는 대로 연결*
2. **Gemini 무료 티어 제외** — 무료 한도는 가장 넉넉하지만, 약관이 무료 서비스에 개인정보를 보내지 말라고 하고 사람이 입력을 읽을 수 있습니다. 제외해도 될까요? *기본값: 제외*
3. **기기 안 인식 첫 다운로드(약 20~45MB, 한 번만)** 괜찮을까요? *기본값: 괜찮음, 셀룰러면 한 번 더 확인*
