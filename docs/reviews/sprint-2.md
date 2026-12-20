# Sprint 2 리뷰

## 개발자 사전 확인: 새 API 실제 호출 결과 (2026-12-20)
비공개 데이터 리포에 curl 로 실제 호출해 확인했다. 토큰은 셸 변수에만 두었다. 테스트 파일은 `_devtest/` 아래에만 만들었고 확인 후 삭제했다(삭제 후 `_devtest` 목록 404 확인). `transactions/`, `settings.json` 경로는 건드리지 않았다.

| 호출 | 결과 | 앱에서 쓰는 방식 |
|---|---|---|
| `GET /repos/{owner}/{repo}` | 200. `private: true`, `permissions: { admin, maintain, push, triage, pull }` 객체 있음, `default_branch: "main"` | 연결 테스트. `private` 로 공개 여부를 판정한다. `permissions.push === false` 이면 경고를 띄우고, 필드가 없으면 검사하지 않는다 |
| `GET /contents/transactions?ref=main` (디렉터리 없음) | 404 `{"message":"Not Found"}` | "원격에 아직 없음"으로 처리하고 오류로 보지 않는다 |
| `GET /contents/?ref=main` (루트 목록) | 200. 배열 `[{ name, path, sha, size, type: "file"\|"dir", … }]` | 루트 목록 1회로 `settings.json` sha 와 `transactions` 디렉터리가 있는지 확인한다 |
| `GET /contents/_devtest` (파일 1개 있는 디렉터리) | 200. 배열 `[{ name:"2026-12.json", type:"file", sha:"<blob sha>" }]`. sha 는 PUT 응답 `content.sha` 와 같다 | 목록 sha 와 `device.sync.sha` 를 비교해서 다른 파일만 GET 한다 |
| `GET /contents/<파일>` | `encoding: "base64"`, `content` 는 **60자마다 `\n`** 이 들어간 base64 | 디코딩할 때 공백·개행을 제거한다 |
| `PUT` 한글 본문 `{"memo":"신혼 적금 ☕"}` | 201. 다시 GET 해서 디코딩하면 같은 문자열. base64 `eyJtZW1vIjoi7Iug7Zi8IOyggeq4iCDimJUifQo=` | 앱의 `utf8ToBase64()` 출력이 이 값과 같음을 단위 테스트로 확인 |
| sha 없이 기존 파일 PUT | 422 `"Invalid request.\n\n\"sha\" wasn't supplied."` | 본문에 `sha` 가 있으면 충돌로 보고 재병합 경로로 보낸다 |
| 틀린 sha 로 PUT | 409 `"<path> does not match <sha>"` | 재병합 경로 |
| GET 응답 헤더 | `cache-control: private, max-age=60, s-maxage=60`, `etag` 있음 | 모든 요청에 `cache: 'no-store'` |
| 없는 브랜치 `?ref=nope-branch` | 404 | "리포를 찾을 수 없어요…" 문구 |
| CORS preflight (PUT, Origin=GitHub Pages) | 204, `allow-origin: *`, `allow-headers` 에 Authorization·Content-Type·X-GitHub-Api-Version 포함 | 브라우저에서 바로 호출할 수 있다 |

## 개발자 단위 테스트 (jsc + 가짜 Contents API)
- 스크립트: scratchpad `synctest.mjs`(리포 밖). 기기 A/B/C 의 localStorage 를 바꿔 가며 같은 가짜 리포로 동기화한다. **96/96 PASS**
- 다룬 경우: 연결 테스트 문구 7종, 첫 연결(빈 원격 / 원격 settings 우선 / 로컬 거래 merge), 동시 추가 409 → 재병합, 같은 거래 동시 수정 LWW(push 순서 양방향), 툼스톤 부활 없음(양방향), 달 이동(두 파일 push), 422 경로, 충돌 3회 실패 시 dirty·대기 유지와 로컬 불변(간격 0.5·1·2s, PUT 4회), 401/403(PUT)/404/5xx/네트워크, 오프라인 큐가 재시작 후 유지, 동시 실행 1개 + 1회 재실행, 알 수 없는 필드·source 보존, 300건(약 100KB) 왕복, settings LWW·검증, 원격 형식 오류(파싱·month 불일치), 상위 schemaVersion → readOnly, 연결 해제, 상태 문구 5종
- 토큰 노출 검사: 요청 URL, 원격 파일 내용, 커밋 메시지, 백업, `device.sync`, 콘솔 로그에 토큰이 없음. 네트워크 오류 객체(헤더가 담긴 메시지)는 버리고 종류만 남김
- Sprint 1 테스트(`test.mjs`, `t3.mjs`, `storetest.mjs`, `corrupttest.mjs`) 결과 동일

## 수동 시나리오 ①~⑥
_(리뷰어가 실제 브라우저 2개로 재현해 결과 기록)_

---

# 리뷰 (reviewer) — 2026-12-20

> 위 "개발자 사전 확인 / 단위 테스트" 는 개발자 기록이다. 아래부터 리뷰어 작성.
> 실제 GitHub API·토큰은 사용하지 않았다(가짜 Contents API 단위 테스트와 코드 추적으로 검토).

## 0. 리뷰어 재실행 결과
| 항목 | 결과 |
|---|---|
| `jsc -m synctest.mjs` | 1부 **89/89 PASS**, 2부 **96/96 PASS** |
| `test.mjs`, `t3.mjs` | 이전 기록(now_*.out, base_*.out)과 출력 동일 |
| `storetest.mjs` | 이전 기록과 차이는 uuid·타임스탬프뿐(동작 동일) |
| `corrupttest.mjs` | ALL PASS (FAIL 0) |
| 문법 검사 (`checkModuleSyntax` 15개 모듈 + `checkScriptSyntax` sw.js) | 16/16 OK |
| CSP 위반 소지 grep (`style` 문자열 속성, inline 핸들러, `javascript:`) | 없음. 스타일은 CSSOM(`el.style`)으로만 넣어 `style-src 'self'` 에 걸리지 않음 |
| `innerHTML` 계열 / `eval` / `new Function` | 없음 |
| 코드에 실제 리포 이름·토큰 하드코딩 | 없음(`src/`, `index.html`, `sw.js`). 문서에 데이터 리포 이름만 나옴(비밀 아님) |
| 리뷰어 추가 시나리오 R1 (device 키 손상 → 백업에 토큰) | **재현됨** → 🔴-1 |
| 리뷰어 추가 시나리오 R2 (로컬 월 키 손상 → 새 입력 → push) | **원격 3건이 1건으로 덮어써짐** → 🟡-1 |

R1·R2 스크립트: `/private/tmp/claude-501/s/735908426089/scratchpad/rv_devcorrupt.mjs`, `/private/tmp/claude-501/s/735908426089/scratchpad/rv_sync2.mjs` (리포 밖).

## 1. AC 판정
| AC | 판정 | 근거 |
|---|---|---|
| B-007 설정 동기화 섹션(리포·브랜치·토큰, 테스트·저장·해제), placeholder `owner/repo`, 하드코딩 없음 | 충족 | `ui/syncsettings.js:73-87,131-167` |
| 토큰 입력 속성 4종 + 저장 후 마스킹 | 충족 | `syncsettings.js:83-87`, `github.js:55-60`, 저장 후 `tokenIn.value=''`(`:117`) |
| 연결 테스트 문구 7종 | 충족 | `github.js:9-21,177-187,246-256`, synctest 1장 |
| `permissions.push === false` 경고 / 첫 PUT 403 같은 문구 | 충족 | `github.js:250`, `sync.js:186` |
| 토큰은 device.github.token 에만 · 백업/원격/로그/URL 미노출 · Authorization 은 api.github.com 만 | **부분 미충족** | 정상 경로는 충족(`github.js:154`, `store.js:408-424`, `sync.js:104-107,256`). 단 device 키가 손상되면 원문(토큰 포함)이 격리 데이터로 백업에 들어감 → 🔴-1 |
| CSP meta | 코드 충족 / 브라우저 확인 필요 | `index.html:5`. 정적 점검상 위반 요소 없음. 실제 Safari 콘솔 확인은 미실시 |
| SW 는 api.github.com 가로채지 않음 | 충족 | `sw.js:64-66` (GET + 같은 origin 만, 외부는 `return`) |
| 연결 해제(로컬 거래 유지) | 충족 | `store.js:603-608`, `syncsettings.js:123-129` (cancel 후 disconnect) |
| 도움말 4항목 | 충족 | `syncsettings.js:21-39` |
| `docs/sync-setup.md` | 충족 | 실토큰·개인정보 없음 |
| B-008 원격 경로·형식·정렬·2칸 들여쓰기 | 충족 | `store.js:511-518,618-636`, `model.js:183-189` |
| 동기화 시점 5종, 연결 없으면 요청 0 | 충족 | `sync.js:281-342` |
| 동시 1개 + 1회 재실행 | 충족 | `sync.js:289-307` |
| Pull: 목록 sha 비교, 원격에만 있는 달, 404=없음 | 충족 | `sync.js:194-224`, `github.js:204-214` |
| Merge = 백업과 같은 함수, 알 수 없는 필드·source 보존 | 충족 | `store.js:652` / `store.js:479` 모두 `mergeTransactions`, `model.js:166` |
| 툼스톤 push·부활 없음, 달 이동 시 두 파일 dirty | 충족 | `store.js:358-364,387`, synctest |
| 원격 검증(파싱/구조/상위 버전) → merge·PUT 안 함, readOnly 재판단 | 충족 | `sync.js:68-96,126-134,219,227,230` |
| settings LWW, 첫 연결 원격 우선 + 토스트, 공용 검증 | 충족 | `store.js:714-734`, `sync.js:207-213,150`, `model.js:199-216`, `store.js:441-446` |
| 첫 연결 시 로컬 전 달 dirty → merge 후 push | 충족 | `store.js:586-600` |
| 커밋 메시지 형식(내용 미포함) | 충족 | `sync.js:104-107` |
| 한글 memo 왕복 | 충족 | `github.js:109-139`, 실측 base64 와 일치(synctest 0장) |
| 300건 왕복 | 충족(단위 테스트) | synctest |
| B-009 직렬 PUT | 충족 | `sync.js:228-243` (for…await) |
| 409/422(sha) 재GET→merge→재PUT, 3회·0.5/1/2s, 실패 시 dirty·로컬 유지 | 충족 | `sync.js:163-190`, `github.js:184-185` |
| 첫 PUT 422 경로 | 충족 | 동일 경로, synctest |
| 401/403/404 즉시 실패, 5xx·네트워크는 다음 시점 | 충족 | `sync.js:102,236,255-263` |
| 수동 시나리오 ①~⑥ | **미실시(확인 필요)** | 리뷰 지침상 실 토큰 사용 금지. 같은 흐름은 가짜 API 로 통과. 실기기 2대 재현은 사용자/메인 세션에서 필요 |
| B-010 오프라인 저장·dirty 영속 | 충족 | 데이터와 device 를 같은 `writeBatch` 로 저장(`store.js:388-389,402`) |
| 대기 건수 = 거래 단위(`sync.pending`), §7 갱신 | 충족 | `store.js:531-580`, `data-schema.md:236` |
| 상태 문구 5종 | 충족 | `ui/syncstatus.js:18-29` (추가로 `대기 N건`, `동기화 대기`, `오프라인` 보조 문구 있음 — 문제 없음) |
| 상태 탭 → 설정>동기화, 마지막 성공·대기·오류·지금 동기화 | 충족 | `app.js:30-34`, `syncsettings.js:49-62,138-154` |
| 원격 변경 새로고침 없이 반영, 시트 열림 시 닫힌 뒤 | 충족 | `app.js:60-74,261-274`, `entry.js` `onEntryClosed` |
| 375px 겹침 없음, 44px | 코드 충족 / 실기기 확인 필요 | `styles/app.css:329-337` (별도 줄, `min-height:44px`) |
| `APP_VERSION` 0.2.0, SW SHELL 에 새 모듈 4개 | 충족 | `version.js:4`, `sw.js:17-27` |

## 2. 이슈

### 🔴 필수

**🔴-1 device 키가 손상되면 토큰 원문이 백업 파일에 들어간다**
- 위치: `src/store.js:53-69`(quarantine), `:71-90`(readJson 이 모든 키를 격리), `:259-262`(getDevice → readJson(KEY_DEVICE)), `:421-422`(exportBackup 이 격리 원문 전체를 `corrupt` 로 포함)
- 문제: `ab:v1:device` 값이 JSON 파싱 실패(또는 객체가 아님)면 원문이 `ab:v1:corrupt:device:…` 로 옮겨지고, 백업 내보내기 때 `corrupt[].raw` 로 그대로 나간다. 원문에는 `github.token` 이 있다. AC "백업 내보내기 파일에 토큰이 없다(device 전체가 백업에서 빠진다)" 위반. Sprint 3 에서 device 에 `ai`(API 키)가 추가되면 같은 경로로 그것도 샌다.
- 재현: `rv_devcorrupt.mjs` — device 에 잘린 JSON(`…"token":"github_pat_FAKESECRET1234"},"sync":`)을 넣고 `init()` → `getDevice()` → `exportBackup()` → `backup contains token: true`.
- 발생 가능성은 낮지만(수동 편집·저장 중단 등) 수정이 간단하고 AC 가 절대 조건이라 필수로 둔다.
- 수정 제안: `KEY_DEVICE` 는 격리하지 않는다(손상 시 원문을 버리고 `{ me: null }` 로 시작 — 연결 정보는 다시 입력하면 됨). 또는 격리하더라도 `exportBackup`/`listCorrupt` 에서 `source === KEY_DEVICE` 항목을 제외한다. 회귀 테스트로 R1 을 synctest 에 추가.

### 🟡 권장

**🟡-1 로컬 월 파일이 격리(손상)되면 sha 가 남아 있어 다음 push 가 원격 파일을 덮어쓴다**
- 위치: `src/store.js:83-86`(월 키 격리 시 `device.sync.sha[path]` 는 그대로), `src/sync.js:220`(sha 가 같으면 pull 생략), `:164`(그 sha 로 PUT)
- 문제: 격리 후 로컬 월은 비어 있는데 sha 는 원격과 같아서 pull 을 건너뛴다. 그 달에 새 거래 1건을 넣으면 `[새 1건]` 만 담긴 파일이 올바른 sha 로 PUT 되어 성공 → 원격의 기존 거래가 사라진다. 다른 기기가 그 거래를 갖고 있으면 그 기기의 merge 가 다시 올려 복구되고 git 히스토리·격리 원문도 남지만, "한 건도 사라지지 않는다" 목표와 어긋난다.
- 재현: `rv_sync2.mjs` — 원격 3건 동기화 → 로컬 `ab:v1:tx:2026-12` 를 잘린 JSON 으로 → 1건 추가 → sync → `remote count after 1 four`.
- 수정 제안: `quarantine()` 이 `TX_PREFIX` 키를 격리할 때 같은 배치로 `device.sync.sha[txPath(ym)]` 를 지운다(다음 sync 에서 반드시 재GET → merge). 또는 sync 단계에서 "sha 는 있는데 로컬 키가 없는 달"을 강제로 pull 대상으로 넣는다.

**🟡-2 저장(연결 변경) 시 진행 중 동기화를 취소하지 않는다**
- 위치: `src/ui/syncsettings.js:116` (`store.connect` 전에 `ctx.sync.cancel()` 없음), `src/sync.js:110-111`(gen 비교)
- 문제: 동기화가 도는 중에 다른 리포/브랜치로 저장하면, 옛 리포로 보내던 runOnce 가 `alive()` 를 통과해 새로 만든 `sync` 상태에 옛 리포의 sha 를 쓰고 dirty 를 지운다. 다음 동기화에서 sha 불일치/원격 없음으로 다시 dirty 가 되어 **데이터 유실까지는 가지 않는다**(`markRemoteMissing`·pull 경로로 자가 복구됨을 코드로 확인). 다만 새 리포의 첫 연결 settings 판정(`firstSettings`)이 옛 sha 때문에 꺼질 수 있다.
- 수정 제안: `onSave` 에서 `connect` 전에 `ctx.sync.cancel()` 호출(연결 해제와 같은 방식).

### 🟢 사소

- **🟢-1 source 검증 완화 — 수용 가능(판정)**. `model.js:166`. 백업 가져오기·원격 모두 "비어 있지 않은 문자열"이면 통과한다. 앱 어디에서도 `source` 로 분기하거나 화면에 출력하지 않으므로(`grep source src/` → 생성 시 `'manual'` 대입뿐) 표시·집계 영향이 없고, Sprint 3 이후 값과의 호환에 필요하다. data-schema §5 메모(`data-schema.md:148`)도 갱신돼 있다. 보완 권장: ① 길이 상한(예: 32자) ② 이후 `source` 를 화면에 보여 줄 때 textContent 로만 넣기 ③ `SOURCES` 상수(`model.js:9`)는 이제 검증에 안 쓰이므로 "알려진 값" 주석을 달거나 data-schema §2 표에 "그 밖의 문자열은 보존" 한 줄 추가.
- **🟢-2 범위 밖 수정 확인 — 적절**. `ui/settings.js:34-35`. Sprint 1 코드에서 `value: settings.members[m].name` 이 줄 끝 `//` 주석 안에 들어가 있어 표시 이름 입력란이 비어 보이던 버그를, 주석을 윗줄로 옮겨 고쳤다(git diff 확인). 동작 변경은 그것뿐이라 수용. 다만 CLAUDE.md 규칙상 범위 밖 수정이므로 스프린트 회고나 백로그에 한 줄 기록해 두기를 권장.
- **🟢-3 같은 id 가 두 달 파일에 존재할 수 있음(달 이동 + 다른 기기 수정)**. `store.js:358-364`. A 가 12월→11월로 옮긴 뒤(12월 툼스톤), B 가 옛 12월 사본을 더 나중 시각으로 수정하거나 열려 있던 수정 시트에서 저장하면(`store.js:357` 이 `deleted:false` 로 되살림) 12월에서도 살아나 두 달에 중복 표시된다. 유실이 아니라 중복이고 LWW 설계상 예상 가능한 한계. 회고·백로그에 "알려진 한계"로 기록 권장.
- **🟢-4 LWW 문자열 비교가 소수 자릿수가 다른 ISO 시각에 약함**. `model.js:64-66` 은 `…00Z` 와 `…00.500Z` 를 둘 다 허용하지만 `pickNewer`(`:222`)·settings 비교(`store.js:721`)는 문자열 비교라 `'Z' > '.'` 때문에 순서가 뒤집힌다. 앱이 만드는 값은 항상 `toISOString()`(밀리초 3자리) 이라 손으로 고친 파일에서만 생긴다. `Date.parse` 비교나 정규식을 `\.\d{3}Z` 로 고정 권장.
- **🟢-5 완전 동률 tie-break 가 로컬 우선**. `model.js:225` — `updatedAt`·`updatedBy` 가 모두 같고 내용이 다르면 각 기기가 자기 것을 유지해 서로 덮어쓰기를 반복할 수 있다(같은 `me` 로 설정한 두 기기가 같은 밀리초에 저장해야 함 → 사실상 없음). 마지막 tie-break 로 `JSON.stringify` 비교를 두면 결정적이 된다.
- **🟢-6 설정 화면에서 토큰 입력 후 다른 버튼으로 포커스가 옮겨진 상태에서 원격 변경이 오면 화면이 다시 그려져 입력한 토큰이 지워진다**. `app.js:60-74` 는 INPUT 에 포커스가 있을 때만 미룬다. 불편 수준(다시 붙여넣기).
- **🟢-7** `store.js:224` 빈 줄 정리.

## 3. 보안 점검 요약 (정상 경로)
- Authorization 은 `request()` 안에서만 만들고 `API_BASE + '/'` 로 시작하지 않는 URL 은 거부(`github.js:154-158`). `credentials:'omit'`, `cache:'no-store'`(`:167-168`).
- fetch 예외 객체는 버리고 `GitHubError('network')` 만 던짐(`:170-173`). `GitHubError` 에는 kind·status·한국어 문구만. `sync.js:256` 로그도 kind·status 만.
- 토큰은 URL 에 들어가지 않음(쿼리는 `ref` 뿐). 커밋 메시지는 경로 + `device.me`.
- 원격 파일은 `serializeMonth`/`serializeSettings` 로만 만들고 device 를 읽지 않음.
- 정상 백업(`exportBackup`)에는 device 가 없음 — 손상 격리 경로만 예외(🔴-1).
- SW 는 GET·같은 origin 만 처리하므로 GitHub API 응답이 CacheStorage 에 들어가지 않음.
- CSP `connect-src 'self' https://api.github.com` 로 다른 곳으로의 fetch 는 브라우저가 차단.

## 4. 최종 판정: **수정 필요**
- 🔴 1건(🔴-1 손상 device 원문의 백업 포함). 수정 후 R1 을 회귀 테스트에 넣고 재확인하면 통과 가능.
- 🟡 2건은 이번 스프린트에서 함께 고치길 권장(특히 🟡-1 은 스프린트 목표 "한 건도 사라지지 않는다"와 직접 관련).
- 별도로 DoD 의 **수동 시나리오 ①~⑥, Safari 콘솔 CSP 위반 확인, 375px 실기기 확인**은 리뷰에서 실행하지 못했다(실 토큰 사용 금지). 배포 전 사용자/메인 세션 확인이 필요하다.

## 수정 결과 (developer) — 2026-12-20
| 항목 | 수정 | 위치 |
|---|---|---|
| 🔴-1 | 일반 규칙 "비밀값은 백업·격리·로그에 절대 포함 안 됨" 구현. `SECRET_KEYS`(현재 `ab:v1:device`, Sprint 3 AI 키도 device 에 두면 자동 적용) 는 손상 시 격리하지 않고 원문을 버린 뒤 `{ me: null }` 로 재시작(로그에 내용 없음, 시작 시 토스트로 재연결 안내). 이중 방어: `listCorrupt`/`exportBackup` 에서 device 출처 격리본은 키·source 둘 다로 제외, 0.2.0 이 남긴 `ab:v1:corrupt:device:…` 는 `init()` 에서 삭제 | `store.js` quarantine 앞 `SECRET_KEYS`·`discardSecret`·`isSecretQuarantineKey`, `listCorrupt`, `init`; `app.js` boot |
| 🟡-1 | 월·settings 키 격리 시 `device.sync.sha[해당 경로]` 삭제 → 다음 동기화가 원격을 먼저 pull·merge. 시작 시 모든 월 키를 한 번 검사 | `store.js` `forgetSha`, `init` |
| 🟡-2 | 저장(연결 변경) 전에 `ctx.sync.cancel()` | `ui/syncsettings.js` onSave |
| 🟢-1 | `source` 길이 상한 32자(`SOURCE_MAX`), `SOURCES` 는 "알려진 값" 주석. data-schema §2 표·§5 메모 갱신 | `model.js`, `docs/data-schema.md` |
| 🟢-2·3·4·5·6 | 범위 밖 수정 기록·알려진 한계·개선안을 백로그 "리뷰 제안 (Sprint 2)" 에 기록(코드 변경 없음) | `docs/backlog.md` |
| 문서 | data-schema §10 에 비밀 키 규칙·sha 제거 추가, 대상에서 device 제외 | `docs/data-schema.md` |
| 기타 | 설정 > 동기화 리포 입력란이 비어 있으면 제안값 `yoonwooseong/account-book-data` 로 채움(메인 세션 요청, 토큰 아님). `APP_VERSION` 0.2.1 | `ui/syncsettings.js`, `version.js` |

재확인 (jsc -m):
- `rv_devcorrupt.mjs` → `backup contains token: false`. 추가 `rv_devcorrupt2.mjs`(옛 격리본 포함) → 저장소·백업·로그 어디에도 토큰 없음, device `{me:null}`, `deviceReset:true`
- `rv_sync2.mjs` → 원격 3건 + 새 1건 = `remote count after 4`(덮어쓰기 없음)
- `synctest.mjs` 89/89, 96/96 PASS · `test.mjs`·`t3.mjs` 이전 출력과 동일 · `storetest.mjs` 차이는 uuid·시각 + init 반환의 `deviceReset:false` 필드뿐 · `corrupttest.mjs` ALL PASS · 문법 검사 16/16 OK
- source 32자 통과 / 33자 거부 확인
