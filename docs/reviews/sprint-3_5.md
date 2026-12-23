# Sprint 3.5 리뷰 — 사진만 올리면 자동 인식 (Groq BYOK + 기기 안 PaddleOCR)

- 리뷰어 · 2026-12-21 · 대상: `git diff HEAD` + 새 파일(`src/import/groq.js`, `ocr-local.js`, `ocr-lines.js`, `ocr-worker.js`, `ocr-quiet.js`, `vendor/ocr/`)
- **최종 판정: 통과 (🔴 0)** — 단, 🟡-1~3 은 "편하게 쓰기" 원칙상 다음 배포 전에 고치기를 권장
- Sprint 3 리뷰 반성(저장 버튼 핸들러 누락을 놓침)에 따라 이번에는 **헤드리스 Chrome 으로 실제 클릭하는 E2E** 를 함께 돌렸다(아래 §3).

## 1. AC 판정

| AC | 판정 | 근거 |
|---|---|---|
| 0. 사전 검증(Groq CORS, Paddle 자원) | ✅ | import-research "메인 세션 실측 결과" 표. 키 필요한 항목은 ⏳ 로 남김(정당) |
| B-034 요청 형식(엔드포인트, Bearer, fetch 옵션) | ✅ | `groq.js:80-89`. E2E 목에서 실제 요청 헤더 = `authorization`, `content-type`, `Origin` 만(쿠키·Referer 없음) |
| B-034 본문(model, image_url data URL, json_schema strict, max_completion_tokens 4096, reasoning_effort) | ✅ | `groq.js:60-78`. E2E 에서 잡은 본문: `model qwen/qwen3.8-27b`, `response_format.type json_schema`, `strict true`, `4096`, `reasoning_effort none`, content `[text, image_url]`, `data:image/jpeg;base64,…` |
| buildPrompt/buildSchema 재사용(복사 없음), Claude 테스트 62건 | ✅ | `groq.js:5` import. claudetest 62/62 |
| finish_reason 분기, toCandidates 재검증 | ✅ | `groq.js:175-185, 218` |
| 세로 긴 이미지 2조각 | ⏳ | 키 없어 "뭉개짐" 검증 불가 → 1장 전송. 사유 기록됨 |
| 오류 매핑 401/403/413·400/429(1회 재시도)/5xx·네트워크 | ✅ | `groq.js:147-168`. E2E: 429×2 → POST 정확히 2회, 6.4초 뒤 한도 문구 + [기기 안에서 인식]. 401 → 키 문구 + [기기 안에서 인식] + [설정 열기] |
| 비용 표시(원화 없음) | ✅ | E2E: "무료(Groq 무료 플랜) · 입력 3,012 · 출력 210 토큰" |
| 연결 테스트(/models + 모델 존재) | ✅ | E2E 목: "연결됐어요…" |
| CSP connect-src 에 api.groq.com 만 | ✅ | `index.html:5` |
| groqtest | ✅ | 61/61 |
| 실측(키 수령 후 정확도 ≥ 90%) | ⏳ | 키 대기 |
| B-035 스파이크 게이트·기록 | ✅ | 스프린트 문서 "스파이크 기록". 아이폰 실기기 ⏳ |
| 자체 호스팅 · README(출처·버전·SHA-256·라이선스) | ✅ | `shasum -a 256` 으로 5개 파일 **모두 README 값과 일치** 직접 확인. 라이선스 원문 2개 + 번들 내 라이선스 고지 |
| 지연 로딩, 확인 창 없이 자동 받기(사용자 지시로 변경), 진행률·취소, 셀룰러 1회 확인 | ✅ | E2E(느린 서버): "처음 한 번 인식 데이터 받는 중… 8%→32%" + 진행 막대 + 취소 → "취소했어요" |
| 별도 캐시 `ab-ocr-v1`, 앱 버전 올라가도 유지, 삭제 버튼 | ✅ | E2E: `sw.js?v=9.9.9` 활성화 후 캐시 = `ab-ocr-v1`(5개 항목 유지) + `ab-shell-9.9.9`(옛 셸 삭제됨) |
| 워커 실행, 진행 `n/m`, 취소 = terminate, 사진이 밖으로 안 나감 | ✅ | E2E: "기기 안에서 읽는 중… 1/3" 에서 취소 → 입력 화면 복귀. 페이지+워커 세션 네트워크 기록에 **외부 요청 0건** |
| 줄 재구성 순수 함수 + 테스트 | ✅ | ocrlinetest 16/16 |
| 결과 → parsePaste → 검토 화면, 인식 못 한 줄 n개 | ✅ | E2E 토스: "인식 못 한 줄 5개" |
| 파서 보강, paste-samples 유지 | ✅ | parsertest 32/32(100%), 라벨 없는 금액 오류 0, 잔액 오사용 0. 영수증 할인 줄(`할인 -1,000원`) 오분류 없음 직접 확인 |
| 가상 캡쳐 3장(실데이터 없음) | ✅ | `docs/samples/images/`, expected.json 에 "가상 데이터" 명시 |
| CSP 'wasm-unsafe-eval', worker-src 'self' | ✅ | 🟢-1 참고 |
| B-036 설정 섹션(방식 4개, Groq 키 password·마스킹·모델·테스트·삭제, 기기 안 상태·삭제, Claude 그대로) | ✅ | E2E 렌더·클릭 확인. 마스킹 `gsk_…wxyz`, DOM 에 원문 키 없음 |
| 자동 순서, AI 오류 시 자동 전환 없이 1탭 | ⚠️ 부분 | 429/5xx/네트워크/키 오류는 버튼 있음. **결과 파싱 실패·토큰 초과·400/413·0건이면 버튼 없음** → 🟡-1 |
| Groq 동의 화면, consentAt | ✅ | E2E: 키 저장 시 confirm 1회 |
| 키 보관 규칙(SECRET_KEYS, 백업·로그 없음) | ✅ | `exportBackup()` 에 `gsk_` 없음(E2E), rv_devcorrupt2 "backup has secret: false, logs have secret: false", Authorization 이 api.groq.com 외 요청에 붙은 경우 0건 |
| data-schema §7, 알 수 없는 mode → auto | ✅ | `store.js` normGroq/normLocal, 문서 갱신 |
| 결과 화면 "어떤 방식으로 인식" | ✅ | E2E: "Groq 무료 AI로 인식" / "기기 안에서 인식(사진이 밖으로 나가지 않았어요)" |
| 오프라인(받아 둔 경우 인식) | ✅ | E2E: 네트워크 오프라인 에뮬레이션에서 문자 캡쳐 → 3건 인식 |
| APP_VERSION 0.4.0 | ✅ | `src/version.js` |

## 2. 탭 수 표 검증 (편하게 쓰기)
E2E 로 실제 눌러 본 결과, 스프린트 문서 표의 정상 경로 탭 수는 **맞다**.
- 불러오기 탭 → 📷 → (셔터·사진 사용) → 자동 인식 → **n건 저장** = 4 ✅ (파일 선택창 `selectSingle`, 버튼 없이 바로 인식)
- ＋ → 📷 → … → 저장 = 5 ✅ (시트 닫히고 불러오기로 이동 확인)
- 불러오기 → 사진·캡쳐 고르기 → 선택 → 추가 → 저장 = 5 ✅ (`selectMultiple`)
- 첫 사용 +0 ✅ (Chrome·Safari 모두 확인 창 없음)
- Groq 429/5xx/네트워크/401 → +1 ✅

표에 **빠진 경로**(실제로는 더 많이 눌러야 함): 🟡-1(AI 결과 이상), 🟡-2(여러 장 중 일부 실패), 🟡-3(첫 다운로드 실패).
불필요한 확인 창은 없었다. E2E 전체에서 뜬 confirm: Groq 동의 1회, "검토 중 n건 사라져요"(검토 중 '처음으로')뿐.

## 3. E2E 결과 (헤드리스 Chrome, 375×812, 실제 마우스 클릭 + 파일 선택창 가로채기)
스크립트: `/private/tmp/claude-501/s/735908426089/scratchpad/rvw/`(e2e.py, s1~s6). Groq 는 CDP Fetch 로 목 응답, **실제 키·외부 호출 없음**.

| # | 흐름 | 결과 |
|---|---|---|
| ① | 불러오기 → 사진 고르기(toss.png) → 42MB 자동 받기 + 인식 4.2초 → 검토 9행(7 선택, 카드대금·이체 의심 2행 빠짐) → **7건 저장** | ✅ 토스트 "7건 저장했어요", 내역 탭 2026년 12월 7건, localStorage `source: paste` 7건 |
| ①b | 영수증+문자 2장 | ✅ 5.3초, "1/2 → 2/2", 영수증 16,300·문자 3행(취소 라벨) — expected.json 과 일치. 서버 로그상 vendor 파일은 처음 1번만 받음 |
| ①c | 오프라인 + 문자 캡쳐 | ✅ 인식됨 |
| ② | ＋ → 금액 12000 → 카테고리 → 저장 | ✅ "저장했어요", manual 1건 |
| ③ | 붙여넣기 → 분석하기 → 1건 저장 | ✅ 내역 이동 + 토스트 |
| ④ | 설정 렌더, 방식 버튼(→ local/auto 저장 확인), Groq 키 저장(동의), 연결 테스트 | ✅ |
| ⑤ | Groq(목) → 검토 → 2건 저장 | ✅ |
| ⑥ | Groq 429×2 → [기기 안에서 인식] → 기기 안 결과 | ✅ POST 2회 뒤 추가 전송 없음 |
| ⑦ | 401 → [설정 열기] | ✅ 설정 탭 이동 |
| ⑧ | 3장 기기 안 인식 중 취소 | ✅ |
| ⑨ | ＋ → 📷(capture) → 검토 | ✅ (이미 저장한 내역이라 모두 '중복 의심'으로 빠짐 — 기대대로) |
| ⑩ | 첫 다운로드 중 취소 / 중간 연결 끊김 / 다시 시도 | ✅ 취소·끊김 모두 받은 파일만 캐시에 남고(2/5) 다음 시도에서 이어 받아 인식 성공. 단 끊김 때 재시도 버튼 없음(🟡-3) |
| ⑪ | 1280px 불러오기·설정 | ✅ 가로 스크롤 없음 |

- 터치 타깃: 불러오기·설정 새 버튼 전부 높이 48~49px. 입력칸 글꼴 16px(확대 없음). 375px 가로 스크롤 없음.
- 콘솔: 앱 오류 0. 목으로 만든 429/401 의 브라우저 "Failed to load resource" 로그와 password 필드 verbose 경고만.
- 버튼 핸들러 전수 점검(`src/ui/*.js`, `app.js`): `h('button')` 중 `onclick` 이 없는 5개(aisettings getBtn/delBtn, entry saveTop/saveBottom, importview saveBtn)는 모두 `addEventListener('click')` 있음. 탭바는 `app.js:122` 위임. **연결 안 된 버튼 0개.**

## 4. 회귀 테스트 · 문법
- jsc: parsertest 32/32 · edgetest 23/0 · reviewtest 67/0 · claudetest 62/0 · groqtest 61/0 · ocrlinetest 16/0 · rulemerge 23/0 · synctest 96/0 · corrupttest ALL PASS · rv_devcorrupt/2 비밀값 없음 · test/t3/synctest 출력 기준선과 동일. storetest 차이는 uuid·시각만, rv_sync2 는 같은 시각 거래 순서만 다름(기준선들끼리도 다름, 기존 비결정성).
- `checkModuleSyntax` 로 `src/**/*.js` + `sw.js` 30개 문법 오류 0.
- vendor SHA-256 5개 README 와 일치.

## 5. 이슈

### 🔴 필수
없음.

### 🟡 권장
**🟡-1 AI 결과 이상·0건일 때 기기 안 인식으로 갈 길이 없음 (안내 문구와 동작 불일치)** — `src/ui/importview.js:422, 469, 493-499`
- 문제: `STOP_CODES` 에 `bad_response`·`max_tokens`·`bad_request`·`other` 가 없어서 `stopErr` 가 null → `aiFail=false` → `failed.files=null` → [기기 안에서 인식] 버튼이 안 나온다. AI 가 "거래 없음"을 돌려줘도 같다.
- 재현(E2E s3): Groq 목이 `finish_reason:"stop"`, content `"not json"` → 화면에 "AI 결과를 읽지 못했어요. 다시 시도하거나 **기기 안에서 인식해 보세요**" 라고 나오지만 버튼은 없다. 방식이 '자동'이면 같은 사진을 다시 올려도 또 Groq 로 간다. 기기 안 인식을 쓰려면 설정 → 방식 '기기 안에서만' → 불러오기 → 사진 다시 고르기(+4~5탭).
- 제안: `method !== 'local'` 이고 결과가 0건이면 오류 코드와 상관없이 `failed.files = list` 를 넣어 [기기 안에서 인식] 을 보여 준다(사진이 밖으로 나가는 방향이 아니라 개인정보 문제 없음). 탭 수 표에도 반영.

**🟡-2 여러 장 중 일부가 429 등으로 멈추면 남은 사진을 다시 골라야 함** — `importview.js:503-511`
- 재현(E2E s3): 2장 중 1장 성공 + 2장째 429×2 → 검토 화면에 "2번째 사진: 오늘 무료 한도…"만 있고 버튼 없음. 남은 사진은 버려진다(`errors` 만 남음). 문구 "남은 사진은 읽지 않았어요"도 앞에서 실패한 사진 자체는 포함하지 않는다.
- 제안: 남은 파일(실패한 사진 포함)을 `session` 에 보관하고 검토 화면 오류 목록 옆에 [남은 n장 기기 안에서 인식] 버튼 → 결과를 지금 행에 이어 붙이기. 최소한 실패한 사진을 다시 고르라는 안내.

**🟡-3 첫 다운로드 실패 시 재시도 버튼 없음, 사진도 버려짐** — `importview.js:472-475, 493-500`
- 재현(E2E s3, 느린 서버에서 연결 끊기): "인식 데이터를 받지 못했어요. 네트워크를 확인하고 다시 시도하세요" 만 나오고 버튼이 없다(`failed.files` 는 AI 실패 때만 채움). 다시 하려면 사진을 다시 골라야 한다(+3탭). 받은 파일은 남아서 이어 받기는 잘 된다.
- 제안: `download`/`offline`/`storage` 실패 때 `failed.files = list` + [다시 시도] 버튼(같은 `runPhotos(ctx, files, 'local')`).

**🟡-4 받은 파일 크기 확인 없이 캐시에 영구 저장** — `src/import/ocr-local.js:79, 94-96`
- 문제: `res.ok` 만 보고 저장한다. 공용 Wi-Fi 로그인 페이지(캡티브 포털)처럼 200 HTML 이 오면 그 내용이 `ab-ocr-v1` 에 들어가고, `isDownloaded()` 는 true 가 되어 다시 받지 않는다. 이후 인식은 매번 "기기 안 인식 중 오류" 만 나고, 회복 방법(설정 > 데이터 삭제)을 화면이 알려 주지 않는다.
- 근거: 파일 크기는 `OCR_FILES[].bytes` 로 이미 알고 있다.
- 제안: `blob.size !== f.bytes` 면 저장하지 않고 `download` 오류. (SHA-256 비교까지 하면 더 좋지만 42MB 해시는 아이폰에서 느릴 수 있으니 크기 비교로 충분.) 워커 init 실패 시 해당 캐시를 지우고 "다시 받아 볼게요" 처리도 고려.

### 🟢 사소
- **🟢-1 `'wasm-unsafe-eval'` 은 Chrome 에서는 문서 CSP 에 없어도 동작** — `index.html:5`. 앱 복사본에서 이 값을 빼고 기기 안 인식을 돌려도 정상 인식(워커는 문서 CSP 를 물려받지 않음). Safari 의 워커 CSP 상속 동작은 확인 못 했으므로 **지금처럼 두는 것이 안전**. 실기기 확인 때 Safari 에서도 필요 없으면 빼서 최소화 가능(확인 필요).
- **🟢-2 캐시가 지워졌는데 `device.ai.local.downloadedAt` 이 남아 있으면 안내가 틀림** — `importview.js:224-230, 363`. 불러오기 화면은 `downloadedAt` 만 보고 "기기 안에서 읽어요"라고 말한다(실제로는 42MB 다시 받음). 설정 화면을 열어야 `null` 로 보정된다(`aisettings.js:163`). 오프라인이면 "오프라인에서는 붙여넣기…"로 끝나서 큰 문제는 없음.
- **🟢-3 셀룰러 경고는 Safari 에서 동작 안 함** — `navigator.connection` 이 없다(코드 주석에도 있음). 아이폰에서는 셀룰러에서도 확인 없이 42MB 를 받는다. 사용자 지시(확인 창 없이)와 사진 화면의 "처음 한 번 약 42MB" 문구로 수용 가능. 결정 기록에 한 줄 남기기 권장.
- **🟢-4 `store.js` 가 `import/groq.js`(→ `claude.js`) 에 의존** — `store.js:10`. 저장소 계층이 인식 모듈을 끌어온다. `DEFAULT_GROQ_MODEL`·`isValidModelId` 를 작은 상수 모듈로 옮기면 경계가 깔끔해짐.
- **🟢-5 Groq 요청 최대 4회 가능** — `groq.js:205-215`. 429(재시도) → 400 reasoning 거절 → 다시 보내기 → 429(재시도). 각각 1회 제한은 지키지만 최악 4 POST. 키 수령 후 `reasoning_effort` 허용 여부가 확정되면 정리 가능.
- **🟢-6 Groq base64 이미지 한도 확인 필요** — `image.js` `MAX_BASE64` 는 10MB, Groq 문서상 base64 한도는 연구 문서에 "미확인"으로 남아 있음. 초과하면 413 → "이미지를 처리하지 못했어요" 로 끝나고 🟡-1 때문에 폴백 버튼도 없음. 키 수령 후 실측 권장.
- **🟢-7 init 실패 시 전송한 ImageBitmap 은 정리되지 않음** — `ocr-local.js:211-212`. `await e.ready` 가 실패하면 `source.close()` 가 불리지 않는다. 워커가 종료되며 묶음이 끝나므로 영향은 작음.
- **🟢-8 Groq 키 삭제 확인 문구** — `aisettings.js:122` "사진은 기기 안에서 읽게 돼요" — Claude 가 켜져 있으면 자동 방식은 Claude 로 간다.

## 6. 보안 정리
- Groq 키: device(`SECRET_KEYS`) 에만 있음 · 백업에 없음(E2E 확인) · 로그 없음(테스트) · URL 없음(상수 URL) · Authorization 은 api.groq.com 요청에만(E2E 네트워크 전수) · 오류 메시지는 고정 문구라 키·응답 본문 없음.
- 사진: 기기 안 인식 중 외부 요청 0건(페이지·워커 세션 모두). AI 실패 시 다른 서버로 자동 전송하지 않음(429 뒤 POST 추가 0회).
- vendor: 원본 그대로(SHA-256 일치), Apache-2.0/MIT/BSL-1.0 고지 있음, 개인 데이터 없음. 샘플 이미지는 가상 데이터.
- XSS: 새 UI 모두 `h()`(textContent) 사용, innerHTML 없음. OCR·AI 결과 텍스트도 input value / textContent 로만 들어감.

## 7. 남은 확인(⏳, 리뷰 범위 밖)
- Groq 실키: 모델 목록, `reasoning_effort:"none"` 허용, 3장 정확도 ≥ 90%, 실제 한도 헤더, 토스 캡쳐 글씨 뭉개짐.
- 아이폰 실기기: 1장 ≤ 20초, 3장 연속 탭 종료 없음(WebKit 304810), 워커 요청이 서비스 워커를 거치는지(오프라인 동작), Safari 워커 CSP(🟢-1).

## 수정 내역 (개발자 · 2026-12-24)
🟡 4개 모두 수정, 🟢-2·🟢-7 수정. APP_VERSION 0.4.0 유지(배포 전), 커밋 안 함.

| 항목 | 수정 | 위치 |
|---|---|---|
| 🟡-1 AI 결과 이상·0건 | AI 경로(Groq/Claude)에서 결과가 0건이면 오류 코드(bad_response·max_tokens·bad_request·other·0건 포함)와 상관없이 `failed.files = list` → [기기 안에서 인식] 버튼. 버튼이 있으면 같은 문구 토스트는 띄우지 않음 | `src/ui/importview.js:538-556`, 버튼 `:263-266` |
| 🟡-2 일부 사진 실패·한도 | 실패·0건 사진 + 멈춘 뒤 남은 사진을 `session.leftover` 에 보관 → 검토 화면에 [남은 n장 기기 안에서 인식](멈춤) / [못 읽은 n장 기기 안에서 인식](개별 실패) 버튼. 결과는 지금 행 뒤에 **이어 붙임**(사용자가 고친 행 유지, 행 key `a{n}r{i}` 로 id 중복 없음). 진행 표시·취소 버튼을 검토 화면에도 둠, 진행 중 저장 막음, 취소하면 버튼 되살림 | `importview.js:450-575`(runPhotos), `:578-618`(finishAppend), `:842-869`(leftoverBox), `:775, 792` |
| 🟡-3 첫 다운로드 실패 | 받기(준비) 단계 실패(`download`/`offline`/`storage`/`declined`/준비 실패, `unsupported` 제외)면 [다시 시도] → 같은 사진으로 `runPhotos(…, 'local')` → 받은 데까지 이어 받고 바로 인식 | `importview.js:545-550`, 버튼 문구 `:266` |
| 🟡-4 받은 파일 크기 확인 | 저장 전 `blob.size !== OCR_FILES[].bytes` 면 저장하지 않고 `download` 오류. 이미 캐시에 있는 항목도 `hasValid()` 로 크기(content-length, 없으면 본문 크기) 검사 → 틀리면 지우고 다시 받음(`isDownloaded`·`download` 모두) | `src/import/ocr-local.js:49-78, 115` |
| 🟢-2 downloadedAt 만 남은 경우 | 불러오기 화면을 그릴 때 `downloadedAt` 이 있으면 실제 캐시를 확인해 없으면 기록을 지우고 안내 문구를 바로 고침. `ensureLocalData` 에서도 캐시가 비었으면 기록 삭제 | `importview.js:282-293, 407-408` |
| 🟢-7 init 실패 시 ImageBitmap | 워커에 넘기기 전(지원 안 함·취소·init 실패) 실패하면 `source.close()` | `ocr-local.js:226-241` |

탭 수 표(`docs/sprints/sprint-3_5.md`)에 🟡-1~3 경로(+1 탭)를 추가했다.

### 확인
- jsc 회귀: parsertest 32/32 · edgetest 23/0 · reviewtest 67/0 · claudetest 62/0 · groqtest 61/0 · ocrlinetest 16/0 · rulemerge 23/0 · synctest 96/0 · corrupttest ALL PASS · rv_devcorrupt/2 비밀값 없음 · t3/test 리뷰 기준선과 동일. storetest·rv_sync2 차이는 uuid·시각·같은 시각 순서뿐(기존 비결정성). `checkModuleSyntax` 30개 파일 오류 0.
- 헤드리스 Chrome E2E(375px, 실제 클릭, Groq 목, 스크립트 `scratchpad/fx35/t1.py`, `t2.py`):
  - 캡티브 포털(200 HTML) → 캐시에 저장 안 됨(0개) + [다시 시도] 표시 ✅
  - 다운로드 중 연결 끊김 → [다시 시도] 클릭 → 이어 받아 검토 화면(16,300원) ✅
  - 캐시의 mjs 를 14바이트 HTML 로 바꿔치기 → `isDownloaded()` false + 그 항목 삭제 → 다음 사진에서 그 파일만 다시 받아 인식 ✅
  - 캐시 삭제 + downloadedAt 남김 → 불러오기 화면 안내 "처음 한 번 … 42MB 를 받아요", downloadedAt null ✅
  - Groq bad_response / 0건 / finish_reason length / 400 → 모두 [기기 안에서 인식] 버튼, 클릭 → 기기 안 결과, 추가 Groq POST 0회 ✅
  - 2장 중 2번째 429×2 → 검토 화면 [남은 1장 기기 안에서 인식] → 클릭 → 4행(고친 첫 행 '수정한가게' 유지) → 3건 저장 ✅. 3장 중 2번째 429 → [남은 2장…] → 진행 중 저장 차단 토스트, 취소 후 버튼 복구, 다시 눌러 13행 ✅
  - 외부 요청 0건, 콘솔 앱 오류 0, 가로 스크롤 없음
- 새 버튼 핸들러: [기기 안에서 인식]/[다시 시도](`onclick`, `importview.js:266`), [남은/못 읽은 n장 …](`onclick`, `:853`), 검토 화면 [취소](`onclick`, `:849`) — 모두 E2E 에서 실제 클릭으로 동작 확인.
