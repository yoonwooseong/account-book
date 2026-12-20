# Sprint 1 리뷰 — 로컬에서 동작하는 MVP

- 작성: 리뷰어(reviewer) · 2026-12-20
- 대상: `index.html`, `manifest.webmanifest`, `sw.js`, `styles/app.css`, `src/**/*.js`, `icons/`, `.gitignore`, `docs/` (공개 리포 노출 관점)
- 배포 예정: 공개 리포 `yoonwooseong/account-book` → `https://yoonwooseong.github.io/account-book/`

## 검증 방법
- 문법: macOS `jsc` 의 `checkModuleSyntax`(src 11개 모듈), `checkScriptSyntax`(sw.js) → **전부 OK**
- 개발자 테스트 스크립트(`test.mjs`, `storetest.mjs`, `t3.mjs`)를 `jsc -m` 으로 다시 실행 → 결과가 아래와 일치함
  - B-004 기준 데이터: 수입 5,500,000 / 지출 1,005,000 / 저축 1,000,000 / 잔액 3,495,000 / 저축률 18.2% / 고정 1,000,000(99.5%) / 사용자별 지출 5,000·0·1,000,000 → **일치**
  - 금액 검증: `""`, `0`, `-5`, `1.5`, `abc`, `10000000000` 거부 / `12,000`, `9999999999` 허용
  - 백업 같은 파일 2회 가져오기: 2회차 `added 0, updated 0` (중복 없음), schemaVersion 2·형식 오류 거부, 용량 초과 시 롤백 확인
- 정적 점검(grep): `innerHTML`/`insertAdjacentHTML`/`eval` 사용 0건, UI 모듈의 `localStorage` 직접 호출 0건(store.js 만), 토큰/이메일/전화번호 패턴 0건
- **실기기(iPhone Safari/홈 화면 PWA) 확인은 하지 못함** → iOS 전용 동작은 "코드상 충족(실기기 확인 필요)"으로 판정

---

## AC 판정표

### B-001 PWA 골격
| AC | 판정 | 근거 |
|---|---|---|
| 정적 파일만, npm·CDN 0 | 충족 | 외부 URL 참조 없음, 빌드 산출물 없음 |
| manifest 필드 + 192/512 아이콘, apple-touch-icon 180, apple meta | 충족 | `manifest.webmanifest`, `index.html:13-20`, `file icons/*` 로 180/192/512 확인 |
| standalone 전체화면 + safe-area | 코드상 충족 (실기기 확인 필요) | `viewport-fit=cover`, `--sat/--sab` 를 `.view`·`.tabbar`·`.sheet-header`·`.onboarding` 에 적용 |
| SW 앱 셸 캐시, 비행기 모드 새로고침, 버전 있는 캐시 이름 | 충족 | `sw.js:6-26` SHELL 에 src 11개·CSS·아이콘 전부 포함, 오프라인 navigate → 캐시된 index.html (`sw.js:53-66`) |
| 하단 탭바 4개, 현재 탭 구분 | 충족 | `index.html:28-33`, `app.js:57-62` `.active` + `aria-current` |
| 하위 경로에서 동작(상대경로) | 충족 | 모든 href/src/import/register 가 상대경로. SW scope = `/account-book/`, manifest `id/start_url/scope = ./` |

### B-002 거래 입력/수정/삭제
| AC | 판정 | 근거 |
|---|---|---|
| ＋ → 입력, 지출(기본)/수입/저축 전환, type별 카테고리 | 충족 | `entry.js:29`, `:70-78`, `:126-136` |
| `inputmode=numeric`, 콤마, 정수, 잘못된 값 저장 불가 | 충족 | `entry.js:38-42`, `:160-181`, `model.js:100-114` |
| 기본값(로컬 오늘, me, fixedDefault, 빈 memo) | 충족 | `model.js:19-21` 로컬 날짜, `entry.js:31,49`, `:138-144` |
| 남편/아내/공동 세그먼트 1탭 | 충족 | `entry.js:108-119` |
| 카테고리 칩, 30일 사용 빈도 → order 정렬 | 충족 | `model.js:271-287`, `entry.js:26,72` |
| 최근 항목 5개(중복 제거) → 채우기, 날짜는 오늘 | 충족 | `model.js:290-304`, `entry.js:146-157` |
| 최소 탭 3회 | 코드상 충족 (실기기 확인 필요) | 탭 핸들러 안에서 동기로 `openEntry` → `focus()` (`app.js:80`, `entry.js:312-315`), 상단 저장 버튼 |
| 저장 레코드 §2 전체 필드 | 충족 | `store.js:271-282` |
| 수정 모드: updatedAt/By 만 갱신 | 충족 | `store.js:263` (id/createdAt/createdBy/source/importKey 유지) |
| 다른 달로 날짜 수정 → 원래 달 툼스톤 + 새 달 같은 id | 충족 | `store.js:264-269`, storetest 결과로 확인 |
| 삭제 = confirm 후 툼스톤 | 충족 | `entry.js:222-229`, `store.js:297-305` |
| 375px 키패드 상태에서 저장 버튼 접근 | 코드상 충족 (실기기 확인 필요) | 상단 헤더 저장 버튼 + `visualViewport` 로 시트 높이 맞춤(`entry.js:284-292`) |

### B-003 내역 목록 · 월 이동
| AC | 판정 | 근거 |
|---|---|---|
| 월 선택기, 대시보드와 공유, 첫 실행 이번 달 | 충족 | `dom.js:45-59`, `app.js:13` |
| 날짜↓ → createdAt↓, 날짜 헤더 + 그날 지출 합계 | 충족 | `model.js:163-167`, `list.js:52-69` (단, 🟢-4 참고) |
| 행: 아이콘·이름·memo·사용자 뱃지·부호 금액·고정 뱃지 | 충족 | `list.js:73-94`, `model.js:85-89` |
| 구분/사용자 필터 즉시 반영 | 충족 | `list.js:22-25,43-45` |
| 빈 달 안내 | 충족 | `list.js:35-41` |
| deleted 미표시 | 충족 | `store.js:211-214` |

### B-004 월간 대시보드
| AC | 판정 | 근거 |
|---|---|---|
| 첫 화면, 4개 숫자 375px 스크롤 없이 | 충족 | `app.js:12`, 2×2 그리드 `app.css:109` |
| 잔액·저축률 계산, 정수 연산, 음수 빨간색 | 충족 | `model.js:117-120, 257-258`, `app.css:121` |
| 카테고리 비중 상위 6 + 기타, 합 100% | 충족 | `model.js:235-247`, 최대 잔여 방식 `distributePercent` |
| 사용자별 지출 | 충족 | `dashboard.js:62-66` |
| 고정 vs 변동 | 충족 | `dashboard.js:69-78` |
| 수입·저축 사용자별 | 충족 | `dashboard.js:81-89` |
| 월 이동 갱신, 빈 달 0원 + 안내 | 충족 | `dashboard.js:46-52` |
| 검증용 테스트 데이터 일치 | 충족 | jsc 재실행 결과 일치 |

### B-005 로컬 저장 · 백업/복원
| AC | 판정 | 근거 |
|---|---|---|
| 키·형식(§1, §3, schemaVersion) | 충족 | `store.js:10-13, 223-227` |
| 재실행 후 유지 | 충족 | localStorage 영속 + `navigator.storage.persist()` |
| 최초 실행 기본 settings 생성 | 충족 | `store.js:106-117`, `categories.js` (prd §6.2 전체) |
| UI 가 localStorage 직접 호출 안 함 | 충족 | grep 결과 store.js 외 0건 |
| 백업 내보내기 (파일명, 공유 시트/다운로드) | 충족 | `settings.js:94-121` |
| 백업 가져오기 (확인, merge, 재가져오기 중복 없음, 상위 버전/형식 오류 거부) | 충족 | `store.js:328-392`, storetest 결과 |
| 쓰기 실패 시 한국어 오류, 앱 계속 동작 | 충족 | `store.js:62-85` 롤백 + `app.js:31-44` |
| `storage.persist()` 호출 | 충족 | `app.js:93-106` |

### B-006 기기 사용자 · 멤버 이름
| AC | 판정 | 근거 |
|---|---|---|
| 최초 1회 "누가 쓰나요?" → device.me | 충족 | `app.js:138`, `onboarding.js` |
| 설정에서 기기 사용자 변경 | 충족 | `settings.js:12-26` |
| 표시 이름 1~10자, 즉시 반영, member 키 불변 | 충족 | `store.js:149-162`, `settings.js:37-49` |
| 앱 버전 표시 | 충족 | `settings.js:89` → `v0.1.0 · sprint-1` |

**AC 결과: 전 항목 충족 (iOS 실기기 의존 4개 항목은 실기기 확인 필요).**

---

## 이슈 목록

### 🔴 필수
없음.

### 🟡 권장

**🟡-1 손상된 저장 데이터를 조용히 덮어쓰고 백업에서도 빠짐 (데이터 유실 위험)**
- 위치: `src/store.js:41-55` (readJson), `:203-208` (getMonthFile), `:106-112` (init), `:309-318` (exportBackup)
- 문제: `JSON.parse` 가 실패하거나 `transactions` 가 배열이 아니면 그 달을 빈 파일로 취급한다. 그러면
  1) 그 달에 거래를 1건 저장하는 순간 원본 문자열을 덮어써서 **복구할 수 없게 되고**,
  2) `listMonths()` 에는 그 달이 그대로 잡히므로 `exportBackup()` 이 **빈 달을 정상처럼 내보낸다**. 그래서 사용자가 "백업해 뒀다"고 믿어도 그 달 데이터는 백업에 없다.
  3) settings 가 손상되면 `init()` 에서 바로 기본값으로 덮어써서 표시 이름이 사라진다(영향은 작음).
- 심각도 판단: 정상 흐름에서는 `setItem` 이 원자적이고 항상 `JSON.stringify` 결과만 쓰기 때문에 **발생 확률은 낮다**(사용자가 직접 수정하거나, 앞으로 버그 있는 버전이 이상한 구조로 저장할 때 정도). 그런데 한 번 생기면 **조용하고 되돌릴 수 없다**. Sprint 1 은 이 기기 단독이라 원격 사본도 없다. 그래서 🔴 는 아니고 🟡 로 판정한다. 그래도 **Sprint 2(동기화) 전에는 반드시 고쳐야 한다**. 동기화가 붙으면 "빈 로컬 파일"이 업로드 판단에 들어간다.
- 수정 제안: 파싱이 실패하면 원본을 `ab:v1:corrupt:<key>:<timestamp>` 로 옮겨 두고(격리), 그 달은 `readOnly` 처럼 쓰기를 막는다. 그리고 배너로 "손상된 데이터가 있어요(백업 후 문의)"를 보여 준다. `exportBackup` 에는 격리한 원본 문자열을 `corrupt` 필드로 함께 넣는다.

**🟡-2 서비스 워커 업데이트: 버전을 두 곳에서 손으로 올림 + 업데이트 직후 HTML과 JS 버전이 섞임**
- 위치: `sw.js:3`, `src/version.js:2`, `sw.js:53-71`, `app.js:108-115`
- 문제:
  1) 정적 자원을 캐시 우선으로 주기 때문에(`sw.js:69-71`), JS/CSS 만 바꾸고 `sw.js` 의 `CACHE_VERSION` 을 안 올리면 sw.js 바이트가 같아서 업데이트가 일어나지 않는다. 그러면 **설치된 아이폰은 계속 옛 JS 를 쓴다**. `version.js` 만 올리고 sw.js 를 빠뜨려도 같은 결과다.
  2) 배포 직후 첫 실행에서는 navigate 만 네트워크 우선이다. 그래서 **새 index.html + 옛 캐시 JS/CSS** 조합으로 한 세션이 돈다. Sprint 1 은 HTML 이 거의 비어 있어서 영향이 적다. 하지만 Sprint 3 에서 탭(불러오기)이 추가되는 것처럼 HTML 구조가 바뀌면 한 세션 동안 UI 가 깨질 수 있다.
  3) 새 SW 가 활성화돼도 사용자에게 알리지 않는다. iOS 홈 화면 PWA 는 백그라운드에서 복귀할 때 navigate 가 일어나지 않아서 업데이트 반영이 늦다.
- 수정 제안: (a) navigate 도 캐시 우선으로 바꿔서 셸 전체를 한 버전으로 맞추거나, index.html 을 SHELL 캐시에서만 서빙한다. (b) `controllerchange`/`updatefound` 때 "새 버전이 있어요 · 새로고침" 토스트를 띄운다. (c) `visibilitychange` 때 `registration.update()` 를 호출한다. (d) 버전 출처를 하나로 만든다. 예를 들어 `sw.js` 를 `./sw.js?v=0.1.0` 으로 등록하고 SW 안에서 `new URL(location).searchParams.get('v')` 로 캐시 이름을 만들면 `version.js` 하나만 고치면 된다. 최소한 CLAUDE.md DoD 에 "배포 시 version.js·sw.js 버전 동시 증가"를 체크 항목으로 넣는다.

**🟡-3 자주 누르는 칩의 터치 영역이 44px보다 작음**
- 위치: `styles/app.css:161-164` (`.chip-btn` 36px, 내역 필터), `:268-270` (`.recent-chip` 36px, 최근 항목), `:251` (`.type-tab` 40px, 지출/수입/저축)
- 문제: 리뷰 기준(44px)보다 작다. 특히 최근 항목 칩은 "최소 탭" 흐름의 핵심 버튼이다.
- 수정 제안: `min-height: 44px` 로 올린다. 375px 에서 필터 줄은 가로 스크롤이라 높이를 늘려도 레이아웃에는 영향이 거의 없다.

### 🟢 사소

1. **기본 설정 `updatedAt=1970` 규칙의 경계** — `store.js:23,109`, `:383-385`. 의도대로, 새 기기의 기본 설정은 백업/원격 설정에 항상 진다. 다만 새 기기에서 **이름을 먼저 바꾸면** updatedAt 이 지금 시각이 된다. 그러면 나중에 가져오는 다른 기기의 설정(이후 Sprint 의 카테고리·예산 포함)이 파일 단위 LWW 로 통째로 진다. Sprint 1 은 바뀌는 게 이름뿐이라 영향이 작다. Sprint 2 에서는 "첫 동기화 때 원격 settings 우선" 또는 필드 단위 merge 를 검토한다. 데이터 유실 심각도: 낮음(설정만 해당, 거래 데이터와는 무관).
2. **백업 settings 검증이 얕음** — `store.js:335-339`. `updatedAt` 형식은 검사하지 않는다. 그래서 `"9999"` 같은 값이 들어오면 그 설정이 앞으로 항상 이긴다. 또 `categories` 의 각 항목(id/type/name)도 검사하지 않아서, 빈 배열이 들어오면 카테고리 선택이 불가능해져 저장을 못 한다. 제안: `isIsoTime(updatedAt)`, 카테고리 항목 형식, 최소 1개 이상인지 검증한다.
3. **readOnly 는 시작할 때만 계산** — `app.js:127-131`, `store.js:118-123`. 다른 탭에서 상위 버전이 저장해도 `invalidate()` 만 하고 readOnly 를 다시 계산하지 않는다. 버전이 다른 탭 두 개를 동시에 띄워야 생기는 극단적인 경우다. 제안: storage 이벤트 때 `init()` 을 다시 부르거나 readOnly 를 재검사한다.
4. **날짜 헤더 지출 합계가 필터를 따름** — `list.js:61`. 사용자 필터가 "아내"이면 그날 아내 지출만 합산되고, 구분 필터가 "수입"이면 합계가 사라진다. 의도한 동작일 수 있으니 기획 확인이 필요하다.
5. **이름 길이가 UTF-16 코드 단위 기준** — `store.js:153-154`, `settings.js:38`. 이모지가 들어간 이름(예: "여보❤️")은 실제보다 길게 계산된다. 제안: `[...v].length` 를 쓴다.
6. **앱을 켜 둔 채 달이 바뀌면** — `app.js:13`. `state.month` 가 부팅 시점 값으로 남는다(월 라벨에 "이번 달로" 힌트는 뜬다). 제안: `visibilitychange` 때 직전 값이 "이번 달"이었다면 새 이번 달로 갱신한다.
7. **SW navigate 캐시 저장이 `waitUntil` 밖** — `sw.js:58-59`. 응답을 반환한 뒤 SW 가 종료되면 저장이 빠질 수 있다(설치 시점 캐시가 있어서 실제 영향은 거의 없음). 제안: `event.waitUntil(...)` 으로 감싼다.
8. **공유 시트로 내보내기 성공 시 피드백 없음** — `settings.js:104-107`. 다운로드 경로에서만 토스트가 뜬다. 공유가 끝난 뒤에도 "백업 파일을 내보냈어요"를 보여 준다.
9. **배너가 보일 때 상단 safe-area 가 이중으로 적용됨** — `app.css:56,61`. 배너와 `.view` 모두 `--sat` 패딩을 가져서 readOnly 배너가 뜨면 상단 여백이 커진다. 상황이 드물어서 사소함.
10. **시트 포커스 트랩 없음** — `entry.js:243`. `aria-modal` 은 있지만 Tab 키 포커스가 뒤쪽 탭바로 빠질 수 있다(데스크톱 키보드 사용자만 해당).

---

## 보안 · 공개 리포 노출 점검
- 토큰: Sprint 1 코드에 토큰 관련 코드·문자열이 없다(`token` grep 0건, js/html).
- XSS: DOM 은 `h()` 로만 만들고, 사용자 입력(memo, 표시 이름, 가져온 카테고리 이름/아이콘)은 전부 `createTextNode`/`textContent` 로 넣는다. `style` 은 CSSOM 할당이라 스크립트를 실행할 수 없다. 문제 없음.
- 공개 리포에 올라가는 것: `docs/`, `.claude/agents/*.md`, 코드, 아이콘. 실데이터·토큰·이메일·전화번호 패턴은 없다. `docs/prd.md` 의 "민준/서연"은 페르소나용 가상 이름이다. `.gitignore` 에 `.claude/settings.local.json`, `*.local.json`, `data/` 가 있다. 개발자 테스트 스크립트와 `user.json` 은 scratchpad 에만 있고 리포 밖이다. **문제 없음.**
- 배포 전 확인: 리포에 커밋할 때 `git status` 로 scratchpad 파일이나 `.DS_Store` 가 섞이지 않았는지 본다.

## GitHub Pages 하위 경로 · SW 점검
- `/account-book/` 하위 경로: 모든 경로가 상대경로라 문제 없다. `https://yoonwooseong.github.io/account-book` (슬래시 없음)은 Pages 가 `/account-book/` 으로 리다이렉트하므로 manifest `start_url: ./` 와 맞는다.
- SW 범위: `./sw.js` 로 등록하므로 scope 는 `/account-book/` 이다. 같은 도메인(`yoonwooseong.github.io`)의 다른 리포 Pages 와 범위가 겹치지 않는다. 다만 캐시 이름 `ab-shell-*` 은 같은 origin 의 다른 Pages 앱과 공유되는 CacheStorage 에 들어간다. 다른 앱이 같은 접두어를 쓰지 않는 한 문제없다(🟢 수준이라 목록에는 넣지 않음).
- 캐시 갱신: install 때 `cache: 'reload'` 로 HTTP 캐시(Pages max-age=600)를 우회하고, activate 때 옛 캐시를 삭제한다. 정상이다. 업데이트 관련 문제는 🟡-2 참고.
- 오프라인: SHELL 이 실제 파일 목록(src 11개)과 정확히 일치함을 확인했다.

## 개발자 보고 "알려진 한계" 판정
| 한계 | 판정 |
|---|---|
| 실기기 미확인 | 배포 후 iPhone 에서 확인 필요: 홈 화면 추가 → 전체화면/safe-area, ＋ 후 키패드 자동 표시, 키보드 위 저장 버튼, 비행기 모드 재실행, 공유 시트 백업. 결과는 회고에 기록 |
| 버전 2곳 수동 증가 | 🟡-2 |
| 손상 데이터를 빈 달로 취급 → 덮어씀 | 🟡-1 (발생 확률은 낮지만 되돌릴 수 없음. Sprint 2 전 수정 필수) |
| 기본 설정 updatedAt=1970 | 🟢-1 (의도대로 동작함. 설정만 영향받고 거래 유실과는 무관) |

---

## 최종 판정: **통과**
- 🔴 0건, 🟡 3건, 🟢 10건. AC 는 전부 코드상 충족하고 문법·로직 테스트도 통과했다.
- 배포는 진행해도 된다. 🟡-1·🟡-2 는 **Sprint 2 시작 전(동기화 도입 전)에 반영**할 것을 강하게 권한다. 🟡-3 은 수정 비용이 작으니 이번 수정 라운드에서 같이 처리하기를 권한다.
- DoD 중 "아이폰 Safari 375px 레이아웃·콘솔 에러 없음"은 실기기/브라우저 확인 후 체크한다.

---

## 수정 결과
- 작성: 개발자(developer) · 2026-12-20 · 앱 버전 `0.1.1`

| 항목 | 조치 | 위치 |
|---|---|---|
| 🟡-1 손상 데이터 격리 | **수정.** 읽을 때 `JSON.parse` 실패 또는 구조 불일치(객체 아님 / `transactions` 배열 아님)면 원본을 `ab:v1:corrupt:<키>:<ISO>` 에 `{source, detectedAt, raw}` 로 옮기고 원래 키 삭제 → 빈 달에 새로 써도 원본은 남음. 격리 키 쓰기마저 실패하면 원본을 그대로 두고 그 키의 쓰기를 `StoreError` 로 차단. `exportBackup()` 은 손상 월을 `months` 에 넣지 않고 원본을 `corrupt` 배열로 포함(가져오기 시 무시). settings 손상도 같은 경로(격리 후 기본값). 시작 배너 + 설정 백업 패널에 "손상 데이터 N건 보관 중" 표시. `data-schema.md` §1·§9·§10 갱신(기존 파일 구조 불변 → schemaVersion 1 유지) | `src/store.js` (`quarantine`, `readJson`, `listCorrupt`, `writeBatch`, `exportBackup`, `init`), `src/app.js` (`bannerLines`), `src/ui/settings.js` |
| 🟡-2 SW 업데이트 | **수정.** (d) 버전 출처를 `src/version.js` 의 `APP_VERSION` 하나로: `./sw.js?v=<APP_VERSION>` 등록, SW 는 쿼리 `v` 로 캐시 이름 생성(sw.js 수정 불필요). 캐시된 옛 JS 는 새 버전을 모르므로 `import('./version.js?fresh=…')`(SW 우회)로 서버 최신 버전을 확인해 다르면 새 URL 로 재등록. (a) 앱 셸 navigate 를 캐시 우선(자기 버전 캐시에서만 응답)으로 바꿔 HTML/JS/CSS 버전 혼재 제거, 업데이트는 `SKIP_WAITING` 메시지로만 활성화(첫 설치·버전 쿼리 없는 옛 SW 대체 시는 즉시). (b) 새 SW `installed` 또는 `waiting` 존재 시 "새 버전이 있어요 · 새로고침" 토스트(버튼 44px) → 탭하면 활성화 후 `controllerchange` 에서 새로고침. (c) `visibilitychange`(1분 스로틀)마다 업데이트 확인. 대기 중 SW 가 있으면 옛 버전으로 재등록하지 않도록 막음 | `sw.js`, `src/app.js` (`setupServiceWorker`, `checkForUpdate`), `src/ui/dom.js` (`toast` action), `styles/app.css`, `src/version.js` |
| 🟡-3 터치 타깃 | **수정.** `.chip-btn`·`.recent-chip` 36→44px, `.type-tab` 40→44px | `styles/app.css` |
| 🟢-5 이름 길이 | 수정. `charCount()`(Intl.Segmenter 그래핀, 미지원 시 코드 포인트) 로 검증, 입력 `maxlength` 는 20 으로 완화(실제 제한은 검증) | `src/model.js`, `src/store.js`, `src/ui/settings.js` |
| 🟢-6 달 바뀜 | 수정. 화면 복귀 시 보던 달이 직전 "이번 달"이었으면 새 이번 달로 이동 | `src/app.js` |
| 🟢-7 navigate 캐시 저장 | 해소. navigate 가 캐시 우선이 되며 런타임 캐시 저장 자체가 없어짐 | `sw.js` |
| 🟢-8 공유 성공 피드백 | 수정. 공유 완료 후에도 토스트 | `src/ui/settings.js` |
| 🟢-9 배너 safe-area 이중 | 수정. 배너가 보일 때 뒤따르는 `.view` 상단 패딩을 8px 로 | `styles/app.css` |
| 🟢-1, -3, -4, -10 | 보류(Sprint 2 동기화 설계/기획 확인 대상) | — |
| 🟢-2 백업 settings 검증 | 보류 → `backlog.md` 개발자 제안에 기록 | — |

### 검증
- `jsc` `checkModuleSyntax` src 11개 + `checkScriptSyntax` sw.js → 전부 OK
- 기존 `test.mjs`·`t3.mjs` 출력 동일, `storetest.mjs` 는 `init()` 반환값에 `corrupt:0` 이 추가된 것 외 동일
- 신규 `corrupttest.mjs`(scratchpad) 19개 항목 ALL PASS: 파싱 불가/구조 불일치 월·settings 격리, 손상 달 저장 후 원본 유지, 백업 `corrupt` 포함·`months` 제외, 재가져오기 중복 없음, 재초기화 시 이중 격리 없음, 격리 실패(용량) 시 원본 보존 + 쓰기 차단, 이모지 이름
- `python3 -m http.server` 에서 `/`, `index.html`, `sw.js?v=0.1.0`, `src/version.js?fresh=1`, 모듈·CSS·manifest·아이콘 200
- 실기기/브라우저에서 업데이트 토스트 흐름은 아직 확인하지 못함 → 배포 후 `APP_VERSION` 을 한 번 올려서 iPhone 에서 확인 필요
- 배포 규칙: **JS/CSS/HTML 을 바꿔 배포할 때마다 `src/version.js` 의 `APP_VERSION` 을 올려야 함**(CLAUDE.md DoD 반영은 제안으로만 남김)
