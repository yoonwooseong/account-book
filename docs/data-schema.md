# 데이터 스키마 — schemaVersion 1

- 작성: 기획(planner) · 2026-12-20
- 규칙: 스키마 변경 시 이 문서를 함께 수정하고 `schemaVersion` 을 올린다(CLAUDE.md). 앱은 자기보다 **높은** schemaVersion 파일을 만나면 쓰기를 중단하고 "앱을 새로고침(업데이트)하세요" 안내.
- 같은 JSON 구조를 **localStorage(Sprint 1)** 와 **GitHub 데이터 리포(Sprint 2~)** 에서 그대로 쓴다 → 동기화 도입 시 변환 불필요.

## 1. 파일 구성

| 경로(데이터 리포) | localStorage 키(권장) | 내용 |
|------------------|---------------------|------|
| `settings.json` | `ab:v1:settings` | 멤버, 카테고리, 예산 (가구 공통) |
| `transactions/YYYY-MM.json` | `ab:v1:tx:YYYY-MM` | 해당 월 거래 (거래 `date` 의 앞 7자리 = 파일 월) |
| `inbox/<YYYYMMDDTHHmmss>-<rand4>.json` | — | 단축어 자동 수집 원문 (Sprint 4~) |
| (기기 전용, 동기화 안 함) | `ab:v1:device` | 이 기기 사용자, GitHub 연결 정보·토큰, 동기화 상태(sha, dirty) |
| (기기 전용, 동기화 안 함) | `ab:v1:corrupt:<원래 키에서 ab:v1: 를 뺀 값>:<ISO 시각>` | 손상 데이터 격리 보관 (§10) |

- 기기 전용 정보(토큰 등)는 **절대 데이터 리포에 올리지 않는다.**

## 2. 거래(transaction)

| 필드 | 타입 | 필수 | 규칙 / 설명 |
|------|------|-----|------------|
| `id` | string | ✅ | 전역 고유. `crypto.randomUUID()` (UUID v4). 생성 후 불변 |
| `date` | string | ✅ | `YYYY-MM-DD` (실제 결제/입금일, 로컬 날짜 기준) |
| `type` | `"income"` \| `"expense"` \| `"saving"` | ✅ | 수입 / 지출 / 저축·투자 |
| `amount` | integer | ✅ | **양의 정수(원)**, 1 ≤ amount ≤ 9,999,999,999. 부동소수·음수 금지. 부호는 `type`으로 판단 |
| `category` | string | ✅ | `settings.categories[].id`. 그 카테고리의 `type`과 거래 `type`이 일치해야 함 |
| `member` | `"husband"` \| `"wife"` \| `"joint"` | ✅ | 누구의 돈인가 |
| `memo` | string | | 0~100자. 가맹점명/메모. 없으면 `""` |
| `fixed` | boolean | ✅ | 고정 성격 여부. 기본값 = 카테고리의 `fixedDefault` |
| `source` | `"manual"` \| `"csv"` \| `"sms"` \| `"paste"` | ✅ | 입력 경로. 파일 업로드(xlsx 포함)는 `csv`. 그 밖의 문자열(1~32자)도 거부하지 않고 보존한다(이후 버전 호환) |
| `createdAt` | string | ✅ | ISO 8601 UTC, 밀리초 포함 (`2026-12-20T03:12:45.120Z`) |
| `updatedAt` | string | ✅ | 동일 형식. 생성 시 = createdAt. **모든 수정·삭제 시 갱신** (merge 기준) |
| `createdBy` | `"husband"` \| `"wife"` | ✅ | 입력한 기기의 사용자(`device.me`). member 와 다를 수 있음 (아내가 공동 지출 입력 등) |
| `updatedBy` | `"husband"` \| `"wife"` | ✅ | 마지막 수정/삭제한 사람 |
| `deleted` | boolean | ✅ | 삭제 툼스톤. 기본 `false` (§4) |
| `deletedAt` | string \| null | | 삭제 시각(ISO). 미삭제 시 `null` |
| `importKey` | string \| null | | 불러오기 중복 판정 키 (예: `2026-12-20|12000|스타벅스`). manual은 `null` |

### 검증 규칙 요약
- `date` 는 실제 존재하는 날짜. 파일 월(`YYYY-MM`)과 `date.slice(0,7)` 일치.
- 날짜를 다른 달로 수정하면: 원래 달 파일에는 **툼스톤**(deleted:true)을 남기고, 새 달 파일에 **같은 id**로 생성 → 다른 기기에서도 이동이 전파됨.
- 알 수 없는 필드는 **보존**(읽고 그대로 다시 씀) → 상위 버전 호환.

## 3. 월 파일 구조

```json
{
  "schemaVersion": 1,
  "month": "2026-12",
  "transactions": [
    {
      "id": "6f1c2b9e-3a4d-4b8e-9b1a-2c7d5e8f0a11",
      "date": "2026-12-01",
      "type": "income",
      "amount": 3850000,
      "category": "salary",
      "member": "husband",
      "memo": "12월 급여",
      "fixed": true,
      "source": "manual",
      "createdAt": "2026-12-01T00:10:00.000Z",
      "updatedAt": "2026-12-01T00:10:00.000Z",
      "createdBy": "husband",
      "updatedBy": "husband",
      "deleted": false,
      "deletedAt": null,
      "importKey": null
    },
    {
      "id": "b2a7e4c1-90d3-4f5a-8e21-7c4b6d9f3e02",
      "date": "2026-12-05",
      "type": "saving",
      "amount": 500000,
      "category": "deposit",
      "member": "joint",
      "memo": "신혼 적금",
      "fixed": true,
      "source": "manual",
      "createdAt": "2026-12-05T01:00:00.000Z",
      "updatedAt": "2026-12-05T01:00:00.000Z",
      "createdBy": "wife",
      "updatedBy": "wife",
      "deleted": false,
      "deletedAt": null,
      "importKey": null
    },
    {
      "id": "0d9e8f7a-6b5c-4d3e-8f2a-1b0c9d8e7f63",
      "date": "2026-12-20",
      "type": "expense",
      "amount": 12000,
      "category": "cafe",
      "member": "joint",
      "memo": "스타벅스",
      "fixed": false,
      "source": "sms",
      "createdAt": "2026-12-20T03:34:10.000Z",
      "updatedAt": "2026-12-20T03:40:02.511Z",
      "createdBy": "husband",
      "updatedBy": "husband",
      "deleted": false,
      "deletedAt": null,
      "importKey": "2026-12-20|12000|스타벅스"
    },
    {
      "id": "9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c64",
      "date": "2026-12-18",
      "type": "expense",
      "amount": 45000,
      "category": "dining",
      "member": "wife",
      "memo": "잘못 입력",
      "fixed": false,
      "source": "manual",
      "createdAt": "2026-12-18T11:00:00.000Z",
      "updatedAt": "2026-12-19T09:00:00.000Z",
      "createdBy": "wife",
      "updatedBy": "wife",
      "deleted": true,
      "deletedAt": "2026-12-19T09:00:00.000Z",
      "importKey": null
    }
  ]
}
```

- 배열 순서는 의미 없음(표시할 때 date 내림차순 → createdAt 내림차순 정렬). 저장 시 `date, createdAt` 오름차순으로 정렬해 두면 git diff가 깔끔(권장).

## 4. 삭제 동기화 방침 (툼스톤)
- **물리 삭제 금지.** 삭제 = `deleted: true`, `deletedAt`·`updatedAt`·`updatedBy` 갱신. 금액 등 나머지 필드는 유지.
- 이유: 물리 삭제하면 merge 시 상대 기기의 사본이 "새 거래"로 부활한다.
- 모든 집계·목록에서 `deleted: true` 는 제외.
- **복원(Could)**: 삭제 직후 "되돌리기" 토스트 → `deleted:false`, updatedAt 갱신.
- 툼스톤 정리: v1에서는 하지 않음(월 파일당 수십 건 수준이라 크기 문제 없음). 필요 시 "90일 지난 툼스톤 제거"를 schemaVersion 2에서 검토.

## 5. Merge 규칙 (동기화, Sprint 2에서 구현 — Sprint 1은 참고)
```
merge(local, remote):
  for id in union(local.ids, remote.ids):
    a = local[id], b = remote[id]
    if 한쪽만 있음 → 그것 채택
    else → updatedAt 이 큰 쪽 채택
           (같으면 updatedBy 사전순 큰 쪽 — 결정적 tie-break)
```
- 삭제도 updatedAt을 갱신하므로 동일 규칙으로 전파된다.
- 기기 시계가 크게 틀리면 LWW가 어긋날 수 있음 → 허용(가정). 미래 시각(현재+1일 초과) updatedAt은 경고 로그.
- (Sprint 2) 동기화와 백업 가져오기는 같은 `mergeTransactions()` 를 쓴다. 레코드를 통째로 채택하므로 알 수 없는 필드는 보존된다. `source` 는 1~32자 문자열이면 알 수 없는 값도 거부하지 않고 보존한다(이후 버전 호환).
- (Sprint 2) 원격 파일은 merge 전에 검증한다: JSON 파싱, `transactions` 배열, `month` = 파일명, 각 거래 §2 검증, `schemaVersion ≤ 1`. 실패한 파일은 merge·PUT 하지 않는다. 상위 schemaVersion 이면 앱 전체 readOnly.

## 6. 설정(settings.json)

| 필드 | 타입 | 설명 |
|------|------|------|
| `schemaVersion` | 1 | |
| `updatedAt` | ISO string | settings 전체 LWW 기준 (설정은 자주 안 바뀌므로 파일 단위 LWW). 앱이 최초 실행 시 자동 생성한 기본 설정은 `1970-01-01T00:00:00.000Z` 로 두어, 백업·원격의 실제 설정이 항상 이기게 한다 |
| `members` | object | `husband`, `wife`, `joint` 키 고정. 값 `{ "name": string(1~10자), "color": "#RRGGBB" }` |
| `categories` | array | §6.1 |
| `budget` | object | §6.2 |
| `rules` | array | 가맹점→카테고리 자동 추천 규칙 (Sprint 3~, 지금은 `[]`) |
| `recurring` | array | 반복 거래 템플릿 (Sprint 3~, 지금은 `[]`) |

### 6.1 카테고리
| 필드 | 타입 | 설명 |
|------|------|------|
| `id` | string | 영문 소문자·숫자·`_`, 고정 키. 사용자 추가 시 `c_<랜덤6>` |
| `type` | income\|expense\|saving | |
| `name` | string | 표시명(1~12자) |
| `icon` | string | 이모지 1개 |
| `fixedDefault` | boolean | 선택 시 fixed 기본값 |
| `order` | integer | 표시 순서 |
| `hidden` | boolean | 숨김(삭제 대신. 과거 거래 표시는 유지) |

- 카테고리는 **삭제하지 않고 숨김**만 허용(과거 거래 참조 보존).
- 거래의 `category` 가 목록에 없으면 "알 수 없음(원래 id)" 로 표시하고 집계는 "기타"에 포함.

### 6.2 예산
| 필드 | 타입 | 설명 |
|------|------|------|
| `monthlyExpense` | integer \| null | 월 지출 총 예산(원). null = 미설정 |
| `monthlySaving` | integer \| null | 월 저축 목표(원) |
| `byCategory` | object | `{ "<categoryId>": integer }` 카테고리별 월 예산 (선택) |

- v1은 매달 같은 예산. 월별 예산 변경은 추후.

### 6.3 예시
```json
{
  "schemaVersion": 1,
  "updatedAt": "2026-12-20T03:00:00.000Z",
  "members": {
    "husband": { "name": "남편", "color": "#4A7BD0" },
    "wife":    { "name": "아내", "color": "#E0708A" },
    "joint":   { "name": "공동", "color": "#5BAE7C" }
  },
  "categories": [
    { "id": "salary",   "type": "income",  "name": "급여",            "icon": "💼", "fixedDefault": true,  "order": 1,  "hidden": false },
    { "id": "housing",  "type": "expense", "name": "주거(월세·대출이자)", "icon": "🏠", "fixedDefault": true,  "order": 1,  "hidden": false },
    { "id": "food",     "type": "expense", "name": "식비(장보기)",      "icon": "🛒", "fixedDefault": false, "order": 5,  "hidden": false },
    { "id": "cafe",     "type": "expense", "name": "카페·간식",         "icon": "☕", "fixedDefault": false, "order": 7,  "hidden": false },
    { "id": "deposit",  "type": "saving",  "name": "예·적금",           "icon": "🐷", "fixedDefault": true,  "order": 1,  "hidden": false }
  ],
  "budget": {
    "monthlyExpense": 2500000,
    "monthlySaving": 1500000,
    "byCategory": { "dining": 300000, "cafe": 80000 }
  },
  "rules": [],
  "recurring": []
}
```
(예시는 일부만. 전체 기본 카테고리는 [prd.md](./prd.md) §6.2 — 앱 최초 실행 시 이 목록으로 settings 생성.)

## 7. 기기 전용 상태 (`ab:v1:device`, 동기화 안 함)
```json
{
  "me": "husband",
  "github": {
    "owner": "<owner>",
    "repo": "<data-repo>",
    "branch": "main",
    "token": "<기기에만 저장>"
  },
  "sync": {
    "lastSyncAt": "2026-12-20T03:41:00.000Z",
    "lastError": null,
    "sha": { "settings.json": "…", "transactions/2026-12.json": "…" },
    "dirty": ["transactions/2026-12.json"],
    "pending": { "transactions/2026-12.json": ["<거래 id>", "…"] }
  }
}
```
- Sprint 1에서는 `me` 만 사용. `github`, `sync` 는 Sprint 2.
- `sync.sha`: 마지막으로 원격과 맞춘 파일의 blob sha. 목록의 sha 와 다른 파일만 GET 한다.
- `sync.dirty`: 원격에 아직 올리지 않은 변경이 있는 경로. 거래·설정 저장과 **같은 localStorage 배치**로 기록되므로 앱을 껐다 켜도 남는다.
- `sync.pending` (Sprint 2 추가): 경로별로 마지막 push 이후 바뀐 거래 id 목록. "대기 N건" = 모든 dirty 경로의 id 수 합. `settings.json` 변경은 `["settings"]` 1건으로 센다. push 성공 시 해당 경로 항목 삭제.
- `sync.lastError`: 마지막 동기화 오류(한국어 문구, 토큰·요청 헤더 없음). 성공하면 `null`.
- 기기 전용 정보만 바뀌었으므로 `schemaVersion` 은 1 그대로. 이전 버전 device 에 `sync` 가 없거나 필드가 빠져 있으면 빈 값으로 보정한다(마이그레이션 불필요).
- **연결 해제** 시 `github`, `sync` 를 통째로 지운다(로컬 거래·설정은 유지).
- **첫 연결**(또는 다른 리포·브랜치로 변경) 시 `sync` 를 새로 만들고, 이 기기의 모든 월 파일을 dirty 로, 그 달의 모든 거래 id 를 pending 으로 둔다 → 원격과 merge 후 push(덮어쓰기 아님). `sha["settings.json"]` 이 없으면 원격 settings 를 `updatedAt` 과 상관없이 채택한다(원격이 없으면 로컬 settings 를 올림).

## 8. inbox 항목 (Sprint 4~, 참고)
```json
{
  "schemaVersion": 1,
  "kind": "sms",
  "receivedAt": "2026-12-20T03:34:10.000Z",
  "sender": "15447200",
  "raw": "[Web발신] 신한카드(1234)승인 홍*동 12,000원(일시불)12/20 12:34 스타벅스",
  "createdBy": "husband"
}
```
- 앱이 파싱 → 검토 큐 → 확정 시 거래(source:"sms") 생성 후 inbox 파일 삭제.

## 9. 백업 파일 (JSON 내보내기, Sprint 1)
```json
{
  "schemaVersion": 1,
  "exportedAt": "2026-12-20T05:00:00.000Z",
  "settings": { "…": "settings.json 과 동일" },
  "months": { "2026-11": { "…": "월 파일과 동일" }, "2026-12": { "…": "" } }
}
```
- 가져오기 시 §5 merge 규칙으로 합침(덮어쓰기 아님) → 같은 백업을 두 번 가져와도 중복 없음.
- 파일명: `account-book-backup-YYYYMMDD.json`.
- 선택 필드 `corrupt`: 격리된 손상 데이터가 있을 때만 `[{ "source": "ab:v1:tx:2026-12", "detectedAt": "ISO", "raw": "원본 문자열" }]` 로 포함(복구용). **가져오기 시에는 무시**한다.

## 10. 손상 데이터 격리 (Sprint 1 리뷰 수정)
- 대상: `ab:v1:settings`, `ab:v1:tx:*` 를 읽을 때 `JSON.parse` 실패 또는 최소 구조 불일치(객체 아님 / 월 파일의 `transactions` 가 배열 아님).
- 처리: 원본 문자열을 `ab:v1:corrupt:…` 키에 `{ source, detectedAt, raw }` JSON 으로 옮기고 원래 키는 삭제 → 그 자리는 빈 값(기본값)으로 다시 쓸 수 있고 원본은 남는다.
- 격리 키 쓰기도 실패(용량 부족 등)하면 원본을 원래 키에 그대로 두고 **그 키의 쓰기를 막는다**(덮어쓰기 방지). 이 경우 백업의 `months` 에서는 빠지고 `corrupt` 에 원본이 담긴다.
- **비밀값 키(`ab:v1:device` — 토큰, Sprint 3 이후 AI 키 등)는 격리하지 않는다**(Sprint 2 리뷰 수정). 손상되면 원문을 버리고 `{ "me": null }` 로 다시 시작한다(연결은 다시 입력). 일반 규칙: 비밀값은 백업·격리·로그에 절대 포함되지 않는다. 이중 방어로 격리 목록·백업 `corrupt` 에서 device 출처 항목은 항상 제외하고, 이전 버전이 남긴 `ab:v1:corrupt:device:…` 키는 시작 시 삭제한다.
- 월 파일·settings 를 격리하면 같은 배치로 `device.sync.sha[해당 경로]` 를 지운다 → 다음 동기화가 원격을 먼저 받아 merge 한 뒤 push(빈 로컬이 원격을 덮어쓰지 않게). 시작 시 모든 월 키를 한 번 검사한다.
- 앱은 시작 시 배너, 설정 > 백업에 "손상 데이터 N건 보관 중"을 표시한다.
- 동기화 대상 아님(기기 전용). 기존 파일 구조는 바뀌지 않으므로(키 추가·백업 선택 필드 추가만) `schemaVersion` 은 1 유지.

## 사용자 확인 필요
1. **환불/취소 처리** — v1은 금액을 양수만 허용합니다. 환불은 원거래를 수정/삭제하거나, 수입 "기타수입"으로 기록하는 방식을 가정했습니다. 괜찮을까요? *기본값: 원거래 수정·삭제 권장*
2. **월 예산** — 매달 동일한 예산 1세트로 시작해도 될까요? *기본값: 동일 예산, 카테고리별 예산은 선택*
