# Sprint 3 리뷰 — 캡쳐·붙여넣기·카메라 자동 등록 (B-011, B-012, B-014, B-030, B-033)

- 리뷰: reviewer · 2026-12-20
- 대상: `ec9108f`(Sprint 2) 이후 작업 트리 변경 전체 — `src/import/*`, `src/ui/importview.js`, `src/ui/aisettings.js`, `src/ui/entry.js`, `src/store.js`(saveImported·learnRules·getAi/setAi/clearAiKey), `src/app.js`, `index.html`(CSP), `sw.js`, `styles/app.css`, `docs/data-schema.md`
- 실제 Claude API·키·GitHub 토큰은 쓰지 않았다(목 fetch·정적 검사만).

## 검증 실행 결과

| 항목 | 결과 |
|---|---|
| 문법 검사(모듈 24개 `checkModuleSyntax` + `sw.js` 스크립트) | 25/25 통과 |
| 모듈 로드(UI 포함 14개, localStorage 목) | 14/14 ok |
| parsertest (가상 샘플 32행) | 금액·날짜·가맹점·구분 모두 맞음 **100%**, 라벨 32/32, 금액 틀렸는데 라벨 없음 **0**, 잔액을 금액으로 씀 **0** |
| edgetest | 23 passed / 0 failed |
| reviewtest (중복·취소·요약·saveImported·learnRules·롤백·여러 달) | 67 / 0 |
| claudetest (요청 body·헤더·stop_reason·검증·오류 분기, fetch 목) | 62 / 0 |
| synctest | 89 / 0, 96 / 0 |
| test, storetest, t3, corrupttest, rv_devcorrupt, rv_devcorrupt2, rv_sync2 | Sprint 2 수정 후 기준 출력과 동일(차이는 uuid·시각·uuid 정렬 순서뿐). `backup/storage/logs has secret: false` |
| 375px 렌더(헤드리스 Chrome, 375px iframe 안에서 직접 재촬영) | 검토 화면·입력 시트·사진 미리보기: `scrollWidth=375`, JS 오류 0, 하단 탭 5개(대시보드·내역·＋·불러오기·설정) 잘림·겹침 없음, 금액 칸 잘림 없음 |

추가 탐침(`rv3/probe.mjs`):
- `resolveMonthDay`: 오늘 2027-01-01 기준 `12/31→2026-12-31`, `1/2→2027-01-02`(+1일 허용), `1/3→2026-01-03`, 윤일 `2/29`(2029-03-01) → `2028-02-29`. 규칙과 일치.
- `buildImageRequest`: 최상위 키 `model,max_tokens,messages,output_config` 뿐(temperature·top_p·top_k·thinking·system·assistant prefill 없음). content 순서 `image,text`, base64 의 `\n`·공백 제거됨, 날짜 접미사 붙은 모델명은 `claude-haiku-5-5` 로 보정.
- `toCandidates`: 소수 금액 → `null`+`uncertain`, 잘못된 날짜 → `null`+`uncertain`, 미래 날짜 → `null`+`uncertain`, 모르는 label → `uncertain`, `<img onerror>` 가맹점은 문자열 그대로(아래 XSS 항목 참고, 화면에는 input value 로만 들어감).

## 중점 점검 결과

### 1) Claude API 요청 형식 — 일치
| 확인 사실 | 코드 근거 | 판정 |
|---|---|---|
| `POST https://api.anthropic.com/v1/messages` | `src/import/claude.js:7`, `:158-166` (`method:'POST'`) | 일치 |
| 헤더 `content-type`, `x-api-key`, `anthropic-version: 2026-10-21`, `anthropic-dangerous-direct-browser-access: true` | `claude.js:8`, `:142-149` | 일치 |
| model `claude-haiku-5-5` \| `claude-sonnet-5-5`(접미사 없음) | `claude.js:16-19`, `:126`, `store.js` `AI_MODELS` | 일치(그 밖의 값은 기본값으로 보정) |
| `max_tokens` | `claude.js:9`(8000), 연결 테스트 16 | 일치 |
| messages: image 블록이 text 앞, base64 줄바꿈 없음 | `claude.js:128-134` (`replace(/\s+/g,'')`) | 일치 |
| `output_config { effort, format:{ type:'json_schema', schema } }` | `claude.js:135-138` | 일치 |
| schema `additionalProperties:false` + `required` (최상위·항목 모두) | `claude.js:75-98` | 일치 |
| temperature/top_p/top_k/thinking/prefill 없음 | `claude.js:124-140`, 탐침으로 키 목록 확인 | 일치 |
| stop_reason `refusal`/`max_tokens` 처리, `end_turn` 만 파싱 | `claude.js:183-194` | 일치(그 밖의 stop_reason 은 `bad_response`) |
| 응답 엄격 검증 | `claude.js:209-241` — 금액 1~MAX 정수, 실제 날짜·미래 거부, label/direction/kind enum, category 는 type 일치 시만, 제어문자 제거·100자 제한·최대 200건 | 충족 |
| 오류 문구에 키·응답 본문 미포함 | `claude.js:24-56`, 실패 응답 본문을 읽지 않음(`:171`) | 충족 |

### 2) AI 키·GitHub 토큰 보안 — 문제 없음
- 키는 `device.ai.apiKey` 에만 저장(`store.js` `setAi`), device 는 `SECRET_KEYS`(`store.js:56`) → 손상 시 격리 대신 폐기, `listCorrupt`·`exportBackup` 제외. `rv_devcorrupt2` 재실행: storage/backup/logs 모두 secret 없음.
- 동기화 대상은 `settings.json`·`transactions/*.json` 뿐이고 device 는 직렬화 경로(`serializeSettings`/`serializeMonth`)에 없다.
- `x-api-key` 는 상수 `API_URL` 로 가는 `postMessages` 에서만 붙는다(`grep` 결과 `apiKey` 를 헤더로 쓰는 곳은 `claude.js:145` 하나). `credentials:'omit'`, `referrerPolicy:'no-referrer'`, `cache:'no-store'`.
- 로그: 새 `console.*` 는 `e.name` 만 남긴다(`entry.js:243`). `unhandledrejection` 은 `e.reason` 을 찍지만 ClaudeError 메시지엔 키가 없다.
- 화면: 키 입력 `type=password`, 저장 후 입력칸 비움, `sk-ant-…abcd` 마스킹(`aisettings.js:105`).
- 리포: 작업 트리·git 이력에 실제 `sk-ant-`/`github_pat_` 값 없음(테스트용 `FAKESECRET` 문자열만, 리뷰 문서). `.gitignore` 에 `*.local.json`.
- CSP `connect-src 'self' https://api.github.com https://api.anthropic.com` — 다른 도메인 추가 없음, `img-src blob:` 로 미리보기 허용(`index.html:5`). `sw.js` 는 교차 출처 요청을 가로채지 않음.
- XSS: `innerHTML`/`insertAdjacentHTML`/`outerHTML` 사용 0건. 모델 출력·붙여넣기 텍스트는 `h()`(textContent/속성) 또는 `input.value` 로만 들어간다(`dom.js:6-28`, `importview.js:374-382`, `:558-561`).

### 3) 데이터 무결성
- `saveImported`(`store.js:472`): 모든 항목을 먼저 `validateTransaction` 으로 검증 → 하나라도 실패하면 아무것도 쓰지 않음. 쓰기는 월 파일들 + settings(규칙) + device(dirty)를 **한 `writeBatch`** 로 처리하고, 실패 시 이전 값으로 복구. reviewtest `전부 롤백` 통과.
- 여러 달: 월마다 `txPath(ym)` 를 dirty/pending 에 추가(`store.js:503-509`) → reviewtest `여러 달 저장` 통과.
- 중복 판정: 기존(툼스톤 제외) + 같은 묶음 앞쪽, `importKey` 일치 또는 같은 금액·±1일·정규화 가맹점 포함(`review.js:46-60`). 취소 행은 제외하고 원거래 삭제 버튼으로 대체.
- 연도 추론: `normalize.js:71-77`, 위 탐침 통과. `오늘/어제` 는 `todayLocal()`(로컬 날짜) 기준.
- 금액: 파서 `toAmount` 정수·1~MAX, AI `Number.isInteger`, 수정 입력 `parseAmountInput`, 저장 전 `canCheck`.
- 규칙 동기화: 아래 🟡-1 참고(G2 로 허용된 범위지만 유실 빈도가 생각보다 높다).

### 4) 카메라
- `capture="environment"` 는 카메라 입력에만, 앨범 입력은 `multiple`(`importview.js:229-248`). body 에 한 번 만들어 재사용, 탭 핸들러 안 동기 `click()`(`:251-255`, `entry.js:277-279`).
- AI 꺼짐/오프라인: `URL.createObjectURL` 로 `<img>` 미리보기만, 전송·저장 없음(`importview.js:275-283`). revoke: 사진 닫기(`:153`), 분석하기(`:142`), 새 사진(`:277`), 화면 떠나기(`:57`, `:61`), 저장(`:515`), 처음으로(`:524`). 누락 경로 없음.
- `image.js` 의 디코드용 objectURL 도 `finally` 에서 revoke, 캔버스 즉시 0 크기로 해제.

### 5) 모바일 UX
- 하단 탭 5개 375px 확인(재촬영). `.tab` `min-height:44px`.
- 새 터치 타깃: `.review-check-wrap` 44×46, `.chip-btn`·`.seg-btn`·`.btn-small`·`.link-btn`·`.unparsed-line`·`.help summary` 모두 `min-height:44px`.
- 입력 font-size: `.input` 16px(`app.css:209`, 클래스 선택자라 `button,input,select,textarea{font:inherit}` 보다 우선), `.paste-area` 16px. 검토 화면의 input·select 모두 `.input` 클래스.

## AC 판정

| AC | 판정 | 근거 |
|---|---|---|
| **B-012** 하단 탭 5개·375px, 입력 시트 "여러 건 한 번에 등록 →" | 충족 | `index.html:33`, `entry.js:280-284`, 재촬영 |
| 입력 방법 2가지(붙여넣기 + clipboard.readText 폴백 / 사진) | 충족 | `importview.js:117-132`, `:173-211` |
| 라이브 텍스트 3단계 안내(접힘) | 충족 | `importview.js:90-100` (`details`) |
| 검토 행: 체크·날짜·금액·가맹점·구분·카테고리·사람·라벨 | 충족 | `importview.js:370-475` |
| 라벨 행 기본 해제, 금액/날짜 빈 행 체크 불가 | 충족 | `review.js:100`, `:106-108`, `importview.js:404-411` |
| 상단 요약·즉시 갱신·모두 선택/해제·모두 공동·모두 나로 | 충족 | `importview.js:488-507`, `:541-546` |
| member 기본 = me, fixed 기본 = fixedDefault | 충족 | `review.js:88-89` |
| 중복 의심 판정(두 번째 붙여넣기 전부 중복) | 충족 | `review.js:46-60`, reviewtest |
| 취소 → 원거래 삭제(확인 후 툼스톤) | 충족 | `review.js:28-39`, `importview.js:430-454` (`deleteTransaction`) |
| n건 저장: source paste·importKey·createdBy, 월별 파일, 토스트, 최다 월 내역으로 이동 | 충족 | `store.js:472-517`, `importview.js:509-520` |
| 50행 성능·44px·금액 잘림 없음 | 충족(실기기 체감 미확인) | 32행 렌더, CSS |
| 떠날 때 "검토 중인 n건이 사라져요" | 충족 | `importview.js:49-63`, `app.js` `setTab`, `beforeunload` |
| **B-011** 순수 함수 파서 | 충족 | `parser.js`, jsc 테스트 |
| 프리셋 3종(9개 카드사, 토스 순서 뒤섞임, 영수증 1건) | 충족 | parsertest 100% |
| 라벨 규칙 | 충족 | parsertest 라벨 32/32 |
| 연도 추론·오늘/어제 로컬 | 충족 | 탐침 |
| 정수 금액·할부 전액 | 충족 | `normalize.js:21-26`, parsertest |
| 인식 못 한 줄 → 탭하면 입력 시트 프리필 | 충족 | `importview.js:555-562`, `entry.js` prefill |
| 가상 샘플 세트·기준(≥90%, 금액 오류 무라벨 0, 잔액 0) | 충족 | `docs/samples/paste-samples.md`, parsertest |
| 실샘플 재측정 | 보류(사용자 샘플 대기) | — |
| 20,000자 제한 | 충족 | `importview.js:137` |
| **B-014** 추천 우선순위 | 충족 | `suggest.js:52-62` |
| 기본 사전 40개+ | 충족 | `dictionary.js` 105개(직접 계수) |
| 바꾸고 저장 시 학습(불러오기·수동) | 충족 | `review.js:157-159`, `entry.js:236-245` |
| rules 형식·가장 긴 match·500개 | 충족 | `suggest.js:27-36`, `:76-98`, data-schema §6.4 |
| settings updatedAt 갱신 → 동기화 | 충족(🟡-1 참고) | `store.js:520-531` |
| **B-030** 스파이크(실제 호출, CORS·usage·모델 비교) | 보류(키 수령 후) | 목 테스트 62건으로 대체 |
| 설정: 토글·password·마스킹·모델·연결 테스트·키 삭제 | 충족 | `aisettings.js` |
| 처음 켤 때 동의, consentAt 저장 | 충족 | `aisettings.js:38-48` |
| 도움말(Console·워크스페이스·만료·Spend limit·Disable) | 충족 | `aisettings.js:16-29` |
| 키 저장 위치·노출 금지·x-api-key 도메인 한정·data-schema §7 | 충족 | 위 2) |
| CSP connect-src 에 anthropic 만 추가 | 충족 | `index.html:5` |
| 파일 선택 최대 10장 | 충족 | `importview.js:289-292` |
| 축소·재인코딩·EXIF·10MB | 충족(구현값 1568px/0.85, 문서에 기록됨) | `image.js` |
| 순차 처리·진행률·취소·부분 실패 허용 | 충족 | `importview.js:285-354` |
| 요청 형식 | 충족 | 위 1) |
| 출력 스키마·지시문(오늘·연도·유형별 기준) | 충족 | `claude.js:73-121` |
| 응답 처리(end_turn·재검증·uncertain) | 충족 | `claude.js:183-241` |
| 비용 표시(usage, 단가 상수·2026-12 주석, 1,450원) | 충족 | `claude.js:13-19`, `:244-255` |
| 오류 문구 401/429/5xx/400/오프라인 | 충족 | `claude.js:24-56`, `importview.js:191-205` |
| 실캡쳐 수동 테스트 | 보류(키 수령 후) | — |
| **B-033** 카메라 버튼(capture) + 앨범 버튼 | 충족 | `importview.js:229-248` |
| 진입점 2곳·44px·body 재사용 입력·동기 click | 충족 | `entry.js:276-279`, `importview.js:181-198` |
| AI 키 있음 → Claude 경로 | 충족 | `importview.js:269-273` |
| AI 키 없음/오프라인 → `<img>` 미리보기 + 라이브 텍스트 안내 → 붙여넣기 | 충족 | `importview.js:146-154`, `:275-283` |
| 사진 비저장·objectURL revoke | 충족 | 위 4) |
| 검토 중 새로 찍으면 확인 | 충족(🟢-2 참고) | `importview.js:263-265` |

## 이슈

### 🔴 필수
없음.

### 🟡 권장

**🟡-1 학습 규칙이 settings 파일 단위 LWW 로 "동시"가 아니어도 유실된다** — `src/store.js:886-906`(`applyRemoteSettings`), `src/store.js:520-531`, `src/ui/entry.js:236-245`
- 문제: 규칙을 배우면 settings 전체의 `updatedAt` 이 갱신되고, 동기화는 settings 를 통째로 LWW 한다. 따라서 두 기기가 **각자 마지막 동기화 이후** 한 번이라도 규칙(또는 이름)을 바꿨다면 한쪽 변경이 통째로 사라진다.
- 근거:
  - A 가 오프라인에서 규칙 학습(t1, dirty) → B 가 나중에 규칙 학습 후 push(t2>t1) → A 동기화 시 `remoteAt >= localAt` 이라 원격 채택 + `clearDirty` → A 의 규칙 유실.
  - 반대로 A 의 로컬이 더 새로우면(`remoteAt < localAt`) A 는 원격을 무시하고 push → B 의 규칙 유실.
  - 수동 입력(＋)에서도 "memo 가 있고 추천과 다른 카테고리"면 매번 학습하므로(사전에 없는 memo 는 거의 항상 `기타`가 추천됨 → 다른 카테고리 선택 시 학습) settings 변경 빈도가 높아져 위 상황이 자주 생긴다.
- 판정 근거: sprint-3 가정 G2 가 "동시 학습 때 일부 유실 허용"이라 🔴 는 아니다. 다만 실제 유실 창은 "동기화 사이 전체"이고 빈도도 높다.
- 수정 제안(작은 변경): `applyRemoteSettings` 에서 어느 쪽을 채택하든 `rules` 는 `(match,type)` 기준으로 합치고 `updatedAt` 이 더 새로운 항목을 남긴다(500개 초과 시 오래된 것부터 삭제). 합친 결과가 원격과 다르면 dirty 유지 → push. 순수 함수(`mergeRules`)로 만들면 jsc 테스트 가능.

**🟡-2 불러오기 탭에서 ＋ 시트를 열고 "카메라로 찍기"를 쓰면 시트가 닫히지 않아 결과가 시트 뒤에 가려진다** — `src/ui/importview.js:262-283`
- 문제: `handlePhotos` 는 현재 탭이 `import` 가 아닐 때만 `ctx.goImport()`(→ `setTab` → `closeEntry`)를 부른다. 이미 불러오기 탭이면 `ctx.render()` 만 하므로 입력 시트가 열린 채로 남는다.
- 재현: 불러오기 탭 → 하단 ＋ → 📷 카메라로 찍기 → 촬영 → 미리보기(AI 꺼짐) 또는 분석 진행률·검토 화면(AI 켜짐)이 시트 아래에 그려지고 사용자는 시트를 직접 닫아야 보인다.
- 수정 제안: `handlePhotos` 첫 부분에서 항상 `closeEntry()`(또는 `ctx` 에 `closeEntry` 노출) 호출.

### 🟢 사소

**🟢-1 붙여넣기와 AI 의 "미래 날짜" 처리 방식이 다르다** — `src/import/normalize.js:71-77` vs `src/import/claude.js:218-220`
- 파서: 연도 없는 `12/22`(오늘 12-20) → 라벨 없이 `2025-12-22`. AI: 미래 날짜 → 날짜 비우고 `uncertain`. 둘 다 AC 규칙에 맞지만 파서 쪽은 1년 전으로 옮겨져도 라벨이 없어 기본 체크된다. 전날 밤 문자를 다음 날 시계가 틀린 기기에서 붙이는 경우 등 드문 상황이므로 사소. 제안: 연도를 작년으로 내린 경우 오늘과 차이가 300일 이상이면 `uncertain` 추가.

**🟢-2 "검토 중인 n건이 사라져요" 확인이 사진을 찍은 뒤에 나온다** — `src/ui/importview.js:263-265`
- 취소하면 방금 찍은 사진이 버려진다. iOS 제스처 제약 때문에 click 전에 confirm 을 띄우기 어렵다면 현 동작 유지 가능. 제안: `openCamera` 에서 검토 중이면 먼저 confirm 후 click(confirm 은 동기라 사용자 제스처가 유지되는지 실기기 확인 필요).

**🟢-3 취소 행을 체크해 저장하면 양수 지출로 저장된다** — `src/import/review.js:142-161`
- 기본 해제라 실수 가능성은 낮지만, 저장 시 지출이 늘어난다(상쇄 아님). 제안: 취소 행은 `canCheck` false 로 두거나 체크 시 "취소 문자는 원거래 삭제로 처리하세요" 안내.

**🟢-4 입력 시트에서 카메라/"여러 건 한 번에 등록 →"를 누르면 입력 중이던 내용이 확인 없이 사라진다** — `src/ui/entry.js:276-284`
- 새 거래 시트에서만 보이므로 영향 작음. 제안: 금액·메모가 채워져 있으면 confirm.

**🟢-5 구조화 출력 enum 에 숨긴 카테고리가 포함된다** — `src/import/claude.js:137` vs `:103`
- 프롬프트 목록은 `!c.hidden` 만, 스키마 enum 은 전체 id. 숨긴 카테고리가 나오면 `categoryOk` 에서 걸러지므로 결과 영향 없음. 일관성을 위해 같은 목록을 쓰면 좋다.

**🟢-6 학습 규칙 match 가 지점명까지 포함한 전체 정규화 가맹점명이다** — `src/import/suggest.js:80`
- `스타벅스 강남R점` 에서 배운 규칙은 `스타벅스역삼점` 에 맞지 않는다. AC("그 정규화 가맹점명")대로이므로 사소. 실사용 피드백 후 "점/지점" 접미사 제거 등 검토.

**🟢-7 모델 단가 상수는 스파이크 때 공식 가격표로 재확인 필요** — `src/import/claude.js:16-19`
- import-research 기록과는 일치. 실제 호출 시 `usage` 와 함께 확인해 리뷰/연구 문서에 남길 것.

**🟢-8 (참고) 개발 시 찍은 스크린샷은 500px 레이아웃을 375px 로 잘라 찍은 것이었다**
- 개발 측 `shots/review.png` 에 `scrollWidth=500` 이 찍혀 있다(375px 확인으로 보기 어려움). 리뷰에서 375px iframe 으로 다시 찍어 `scrollWidth=375`·넘침 없음을 확인했으므로 결과에는 문제 없음. 다음 스프린트부터는 `wrap.html`(iframe) 경유로 찍을 것.

## 실기기·키 수령 후 확인 필요 (판정에 포함하지 않음)
1. B-030 스파이크: github.io 에서 CORS, `output_config.format` 응답·`stop_reason`·`usage`, Haiku/Sonnet 결과 비교 — 키 값은 남기지 않는다.
2. 실캡쳐 3종 수동 테스트(토스 8건+, 영수증 1건, 카드 문자 취소 포함).
3. 홈 화면 PWA 의 `<img>`(blob URL) 에서 라이브 텍스트 길게 누르기 동작.
4. iOS 에서 `capture="environment"` 로 후면 카메라 직행, 앨범의 HEIC → `createImageBitmap` 디코드.

## 최종 판정: **통과**
- 🔴 0건. 🟡 2건(규칙 LWW 유실 완화, 불러오기 탭에서 시트 미닫힘)은 이번 수정 단계에서 처리 권장.
- B-030 스파이크·실캡쳐 테스트·실샘플 재측정은 외부 입력(API 키·사용자 샘플) 대기 항목으로, 코드 판정과 분리해 보류로 기록한다. 키를 받으면 위 "확인 필요" 1·2 를 이 문서에 추가한다.

## 수정 결과
- 수정: developer · 2026-12-20 · `APP_VERSION` 0.3.1 (schemaVersion 1 유지)

| 항목 | 처리 | 내용 |
|---|---|---|
| 🟡-1 규칙 LWW 유실 | 수정 | `src/import/suggest.js` `mergeRules`(순수 함수): 키 `match+type` 단위 병합, 같은 키는 `updatedAt` 최신(없으면 0) → `updatedBy` → JSON 문자열 순, `deleted:true` 툼스톤 존중(추천 제외, 더 새로 배우면 부활), 형식 오류 항목 보존, 상한 500. `src/store.js` `applyRemoteSettings`: 원격/로컬 어느 쪽을 채택하든(force 포함) rules 를 병합, 결과가 원격과 다르면 settings `updatedAt` 을 올리고 dirty → push. 같으면 push 없음(수렴). data-schema §6.4 갱신(`updatedAt` 누락 0 취급, 선택 필드 `deleted`). |
| 🟡-2 시트 미닫힘 | 수정 | `handlePhotos` 시작 시 항상 `ctx.closeEntry()` (`src/app.js` ctx 에 `closeEntry` 추가). |
| 🟢-2 찍은 뒤 확인 | 수정 | `openCamera` 에서 검토 중이면 click 전에 confirm(동기, 같은 탭 처리 안). 확인받았으면 `handlePhotos` 에서 다시 묻지 않음, 촬영 취소(`cancel` 이벤트) 시 플래그 해제. iOS 실기기에서 confirm 뒤 카메라가 뜨는지 확인 필요. |
| 🟢-3 취소 행 저장 | 수정 | `canCheck` 가 취소 행은 false → 체크·모두 선택·저장 모두 제외. 행에 "취소 문자는 저장하지 않아요. 원거래가 있으면 삭제하세요." 안내. |
| 🟢-4 입력 내용 유실 | 수정 | 입력 시트의 카메라/"여러 건 한 번에 등록 →" 에서 금액·메모가 있으면 "입력 중인 내용이 사라져요" 확인. |
| 🟢-1, 5, 6, 7, 8 | backlog | `docs/backlog.md` "리뷰 제안 (Sprint 3)" |

검증(jsc): 문법 25/25, rulemerge(신규) 23/0 — 두 기기 다른 규칙 둘 다 보존, 같은 규칙 다른 카테고리 최신 우선(양방향), 툼스톤, 500 상한, force, 수렴. parsertest 100%, edgetest 23/0, reviewtest 67/0, claudetest 62/0, synctest 89/0·96/0, test·storetest·t3·corrupttest·rv_devcorrupt·rv_devcorrupt2 리뷰 기준 출력과 동일(uuid·시각 제외), rv_sync2 는 uuid 정렬 순서 차이뿐. secret 노출 false.
