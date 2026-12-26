# 데이터 스키마 — schemaVersion 1 (암호화 봉투는 2, §11)

- 작성: 기획(planner) · 2026-12-20
- 규칙: 스키마 변경 시 이 문서를 함께 수정하고 `schemaVersion` 을 올린다(CLAUDE.md). 앱은 자기보다 **높은** schemaVersion 파일을 만나면 쓰기를 중단하고 "앱을 새로고침(업데이트)하세요" 안내.
- 같은 JSON 구조를 **localStorage(Sprint 1)** 와 **GitHub 데이터 리포(Sprint 2~)** 에서 그대로 쓴다 → 동기화 도입 시 변환 불필요.

## 1. 파일 구성

| 경로(데이터 리포) | localStorage 키(권장) | 내용 |
|------------------|---------------------|------|
| `settings.json` | `ab:v1:settings` | 멤버, 카테고리, 예산 (가구 공통) |
| `transactions/YYYY-MM.json` | `ab:v1:tx:YYYY-MM` | 해당 월 거래 (거래 `date` 의 앞 7자리 = 파일 월) |
| `inbox/<YYYYMMDDTHHmmss>-<rand4>.json` | — | 단축어 자동 수집 원문 (Sprint 4~) |
| `vault.json` | — | 암호화 정보. 있으면 이 리포의 settings·월 파일은 암호화 봉투 (§11) |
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
| `importKey` | string \| null | | 불러오기 중복 판정 키 (예: `2026-12-20|12000|스타벅스`). manual은 `null`. 0.6.0 부터 가맹점 부분은 **원래 이름**(인식한 이름)이다. 0.5.0 이하는 저장할 때의 이름 |
| `importName` | string (선택) | | 불러온 거래의 원래 이름(0~100자, 0.6.0~). 이름을 바꿔도 그대로 둔다. 직접 입력한 거래와 0.5.0 이하 거래에는 없음. 형식이 틀리면 거부하지 않고 없는 것으로 본다 |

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
           (같으면 updatedBy 사전순 큰 쪽, 그래도 같으면 JSON 문자열 큰 쪽 — 결정적 tie-break)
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
| `rules` | array | 가맹점→카테고리 학습 규칙 (Sprint 3~). 항목 형식은 §6.4 |
| `renames` | array (선택) | 거래처 이름 바꾸기 규칙 (0.6.0~). 없으면 `[]` 로 본다. §6.5 |
| `goal` | object (선택) | 자산 목표 (B-047, v0.9.0~). 형식은 §6.6 |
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

- 나중에 추가한 기본 카테고리(`food_personal`, v0.8.2)는 저장된 목록에 없으면 읽을 때 채우고, 다음 설정 저장 때 함께 기록된다. 사진 인식 AI 의 선택지에서는 뺀다.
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

### 6.4 가맹점 → 카테고리 학습 규칙 `rules[]` (Sprint 3, B-014)
| 필드 | 타입 | 설명 |
|------|------|------|
| `id` | string | `r_<영문소문자·숫자 6자>` |
| `match` | string | 정규화 가맹점 키워드(괄호 내용·`㈜`·`(주)`·공백·특수문자 제거, 영문 소문자) |
| `type` | income\|expense\|saving | 이 type 거래에만 적용 |
| `category` | string | `categories[].id` (그 type 의 카테고리여야 적용) |
| `exact` | boolean (선택) | 이름을 바꾼 가게의 규칙(0.6.0~). `true` 면 `match` 는 §6.5 의 키(괄호 안 글자 포함)이고, 가맹점의 키와 완전히 같을 때만 적용한다. 포함 규칙보다 먼저 본다. 0.5.0 이하는 무시하고 포함 매칭으로 쓴다(추천에만 영향) |
| `updatedAt` | ISO string | 마지막으로 배운(또는 삭제한) 시각. 병합 기준. 없거나 형식이 틀리면 0(가장 오래됨) 취급 |
| `updatedBy` | husband\|wife | 배운 기기 사용자 |
| `deleted` | boolean (선택) | 규칙 툼스톤. `true` 면 추천에 쓰지 않고 병합 때 같은 규칙의 옛 항목을 이긴다. 없으면 `false` 취급 (현재 삭제 UI 는 없음, 병합 호환용) |

```json
{ "id": "r_k3x9qa", "match": "네이버페이", "type": "expense", "category": "shopping", "updatedAt": "2026-12-20T03:00:00.000Z", "updatedBy": "husband" }
```
- 매칭: **정규화 가맹점명이 `match` 를 포함**하면 적용. 여러 개가 맞으면 `match` 가 가장 긴 규칙.
- 추천 우선순위: ① rules ② AI 추천(사진 인식 결과에 있을 때) ③ 기본 사전(코드 상수 `src/import/dictionary.js`, settings 에 넣지 않음) ④ type 별 기타(`expense_etc`/`income_etc`/`saving_etc`).
- 학습 시점: 불러오기 검토 화면에서 추천과 다른 카테고리로 저장할 때, 수동 입력(＋)에서 memo 가 있고 추천과 다른 카테고리로 저장할 때. 같은 `match`+`type` 이 있으면 `category`·`updatedAt`·`updatedBy` 갱신, 없으면 추가.
- 최대 **500개**. 넘으면 `updatedAt` 이 오래된 것부터 지운다.
- 규칙이 바뀌면 settings `updatedAt` 을 갱신 → Sprint 2 settings 동기화로 상대 기기에 전파.
- **동기화 병합(Sprint 3 리뷰 🟡-1, `mergeRules`)**: settings 의 나머지 필드는 파일 단위 LWW 지만, `rules` 는 어느 쪽을 채택하든 **규칙 키(`match`+`type`) 단위로 합친다.**
  - 한쪽에만 있는 규칙은 보존. 같은 키는 `updatedAt` 이 더 새로운 항목(툼스톤 포함), 같으면 `updatedBy` 사전순 큰 쪽, 그래도 같으면 JSON 문자열 큰 쪽(두 기기가 같은 결과).
  - 키를 만들 수 없는 형식 오류 항목은 양쪽 것을 중복 없이 보존. 결과 순서는 원격 순서 + 로컬에만 있는 항목.
  - 합친 뒤 500개를 넘으면 `updatedAt` 오래된 것부터 삭제. 시각이 같으면 JSON 문자열로 갈라 두 폰이 같은 것을 버린다.
  - 합친 `rules` 가 원격과 다르면 settings `updatedAt` 을 현재 시각(원격보다 작으면 원격 값)으로 올리고 push 대상으로 표시. 같으면 push 하지 않는다(수렴).
  - 첫 연결(force 채택)에도 이 기기의 규칙은 합쳐서 보존.
- 형식이 틀린 항목(원격·백업에서 온 값)은 추천에 쓰지 않고 그대로 보존한다.
- 기존 빈 배열 필드의 항목 형식을 정한 것이라 기존 데이터에 영향이 없어 **schemaVersion 1 유지**. `deleted` 는 선택 필드이고 `updatedAt` 누락은 0 으로 읽으므로 0.3.0 데이터도 그대로 호환(마이그레이션 불필요).

- **0.6.0**: 불러온 거래는 배우기와 찾기 모두 **원래 이름**으로 한다(바꾼 이름 아님). 직접 입력한 거래는 메모 그대로. 이름만 바꾼 저장은 그 카테고리를 `exact` 규칙으로 남기되, 이미 적용되는 규칙이 있거나 카테고리가 기타(`*_etc`)·기본값이면 남기지 않는다. 이름 규칙이 있는 가게에서 카테고리를 직접 고르면 그 가게의 `exact` 규칙에 기록한다.

### 6.5 거래처 이름 바꾸기 `renames[]` (Sprint 5, B-042 · v0.6.0)
코드: `src/import/rename.js`.

| 필드 | 타입 | 설명 |
|------|------|------|
| `from` | string | 원래 이름의 키(1~300자, `normalize.js` `renameKey`). 전각/반각·대소문자·공백·법인 표기(`(주)` `㈜` `(유)` `주식회사` 등)만 무시하고 괄호 안 글자와 기호는 남긴다. 글자·숫자가 없는 이름은 키가 없다 |
| `name` | string (선택) | 화면에 보일 원래 이름. 키가 `from` 과 같아야 하고, 아니면 `from` 을 보여 준다 |
| `to` | string | 새 이름(1~100자, 앞뒤 공백·제어 문자 없음). 툼스톤에는 없음 |
| `updatedAt` / `updatedBy` | ISO string / husband\|wife | 병합 기준. 이전 값이 지금보다 미래면(폰 시계 차이) 그 값 + 1ms |
| `deleted` | boolean (선택) | 툼스톤 |

```json
{ "from": "가나상사", "name": "가나상사", "to": "구내식당", "updatedAt": "2026-12-24T03:00:00.000Z", "updatedBy": "wife" }
```
- 적용: 키가 `from` 과 **완전히 같을 때만**, 한 번만(가→나, 나→가가 있어도 결과를 다시 찾지 않음). `가상페이(분식)` 과 `가상페이(꽃집)` 은 다른 가게다.
- 병합: `rules` 와 같은 방식(§6.4), 키는 `from`, 최대 500개. 형식이 틀린 항목은 `rules` 와 달리 버린다. 백업의 settings 를 채택할 때도 이 기기의 `renames` 와 합친다.
- 거래의 원래 이름: `importName` → 없으면 `importKey` 의 가맹점 부분(메모를 정규화한 값과 같으면 메모). 이 거래의 이름을 바꿀 때 `importName` 을 채운다.
- 중복·취소 비교: 원래 이름끼리, 그리고 저장된 메모와 후보의 원래 이름·바뀐 이름을 모두 본다(0.5.0 이 잡던 것을 놓치지 않게).
- 과거 내역 일괄 변경: **글자 그대로** 비교한다(앞뒤 공백 제외). 불러온 거래는 같은 키이고 메모가 아직 원래 이름이거나 직전 규칙의 이름일 때, 직접 입력한 거래는 메모가 원래 이름과 같을 때만. 방금 저장한 묶음은 뺀다. `updatedAt` 은 이전 값 + 1ms 라 상대 폰이 따로 고치거나 지운 내용이 이긴다.
- 규칙을 만드는 때: 검토 화면에서 이름을 바꿔 저장할 때, 내역 수정에서 고치기 전 메모가 원래 이름이거나 규칙이 붙인 이름일 때. 따로 적은 메모를 고치면 만들지 않는다.
- **schemaVersion 1 유지**: 모두 선택 필드이고 0.5.0 도 모르는 필드를 보존한다. 올리면 0.5.0 폰의 저장이 멈춘다. `renames` 가 없던 0.5.0 이 settings 를 덮어 올려도, 규칙을 가진 0.6.0 폰이 다음 동기화에서 다시 올린다.

### 6.6 자산 목표 `goal` (Sprint 6, B-047)
| 필드 | 타입 | 설명 |
|------|------|------|
| `name` | string | 1~20자 |
| `amount` | integer | 목표 금액(1 이상) |
| `due` | `YYYY-MM` \| null | 목표 달(선택) |
| `at` | `YYYY-MM-DD` | 자산을 맞춘 날. 이 날짜 **다음 날부터** 오늘까지의 `saving` 거래가 더해진다 |
| `assets` | object | `saving`·`invest`·`cash`·`home`·`etc` 금액(정수, 0 이상) |
| `loan` | integer | 대출 잔액. 순자산 = `assets` 합계 − `loan` |
| `start` | `{ at, net }` | 목표를 정한 날과 그때의 순자산. 음수로 시작했으면 진행률의 0% 지점. 나중에 빚이 더 커지면 그날로 다시 잡는다 |
| `infoAt`, `assetsAt` | ISO string | 목표 / 자산 금액을 고친 시각. 병합 기준 |
| `updatedAt`, `updatedBy` | | 병합 기준 |
| `deleted` | boolean (선택) | 지웠다는 표시. 나머지 필드는 없다 |

- 동기화·백업 가져오기에서 어느 쪽 settings 를 채택하든 `goal` 은 합친다. `name·amount·due` 는 `infoAt`, `assets·loan·at` 은 `assetsAt` 이 늦은 쪽, 나머지는 `updatedAt` 이 늦은 쪽. 한쪽이 지운 표시면 `updatedAt` 이 늦은 쪽 전체.
- 형식이 틀리면 목표가 없는 것으로 보여 주고 값은 그대로 둔다. 선택 필드라 `schemaVersion` 은 1 그대로이고, 옛 앱은 모르는 필드로 보존한다.
- 축하 표시를 본 단계는 `device.goalStep`(`{ key, step }`)에 기기별로 둔다(동기화·백업 제외).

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
  "ai": {
    "enabled": true,
    "apiKey": "<기기에만 저장 — Claude API 키>",
    "model": "claude-haiku-5-5",
    "consentAt": "2026-12-20T03:00:00.000Z",
    "mode": "auto",
    "groq": {
      "apiKey": "<기기에만 저장 — Groq API 키>",
      "model": "qwen/qwen3.8-27b",
      "consentAt": "2026-12-21T03:00:00.000Z"
    },
    "local": {
      "engine": "paddle",
      "downloadedAt": "2026-12-21T03:05:00.000Z",
      "bytes": 42108305
    }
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
- `vault`, `sync.enc`, `sync.vault`, `vaultLaterAt` (Sprint 4): §11.
- **연결 해제** 시 `github`, `sync`, `vault` 를 통째로 지운다(로컬 거래·설정은 유지).
- `followCategory` (Sprint 5, B-045 · v0.8.1, 선택): `false` 면 카테고리를 고쳐도 이름이 같은 내역에 퍼뜨리지 않고 규칙으로 배우지도 않는다. 없으면 켜짐. 이 기기에만 저장(동기화·백업 제외).
- `ai` (Sprint 3, B-030 · 선택 기능): `enabled`(boolean, 기본 false), `apiKey`(사용자 본인 Claude API 키, 없으면 필드 없음), `model`(`claude-haiku-5-5` 기본 \| `claude-sonnet-5-5`, 그 밖의 값은 기본값으로 보정), `consentAt`(처음 켤 때 전송 동의 시각 ISO, 없으면 null).
  - `apiKey` 는 GitHub 토큰과 같은 규칙: device(`SECRET_KEYS`) 에만 있으므로 백업·데이터 리포·격리본·로그·URL·오류 메시지에 들어가지 않는다. `x-api-key` 헤더로 `https://api.anthropic.com` 요청에만 붙는다. 연결 해제(GitHub)와 무관하게 유지되고, "키 삭제" 시 `apiKey` 제거 + `enabled:false`.
  - device 가 손상되면 §10 규칙대로 키도 버려진다(다시 입력). 기기 전용이라 **schemaVersion 1 유지**.
- `ai` 확장 (Sprint 3.5, B-034~036 · v0.4.0): 기존 `enabled`/`apiKey`/`model`/`consentAt` 은 **Claude 설정으로 그대로** 둔다(구버전 호환, 마이그레이션 없음). 추가 필드:
  - `mode`: `"auto"`(기본) \| `"groq"` \| `"claude"` \| `"local"`. 알 수 없는 값은 `auto` 로 보정. 자동 순서 = Groq(키+동의+온라인) → Claude(키+동의+온라인) → 기기 안 인식 → 라이브 텍스트 안내.
  - `groq`: `{ apiKey, model, consentAt }`. `apiKey` 는 사용자 본인 Groq 무료 키(없으면 필드 없음), `Authorization: Bearer` 헤더로 `https://api.groq.com` 요청에만 붙는다. `model` 기본 `qwen/qwen3.8-27b`(형식이 이상하면 기본값), `consentAt` 은 처음 키를 저장할 때 받은 전송 동의 시각(없으면 null). "Groq 키 삭제" 시 `apiKey` 만 제거(동의 기록 유지).
  - `local`: `{ engine: "paddle"|"tesseract"|null, downloadedAt, bytes }` — 기기 안 OCR 자원(Cache API `ab-ocr-v1`)을 받은 상태 표시용. 실제 판정은 캐시 존재 여부로 다시 확인하며, 캐시가 지워졌으면 `null`/0 으로 되돌린다.
  - Groq 키도 GitHub 토큰·Claude 키와 같은 규칙(device = `SECRET_KEYS`): 백업·데이터 리포·격리본·로그·URL·오류 메시지에 없음. 기기 전용이라 **schemaVersion 1 유지**.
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

## 11. 내역 암호화 (Sprint 4, B-039 · v0.5.0)
코드: `src/vault.js`(암호), `src/sync.js`(규칙), `src/ui/vaultpanel.js`(화면). 아래 값은 모두 가상.

`vault.json` (리포 루트. 이 파일이 있으면 암호화된 리포):
```json
{ "schemaVersion": 2,
  "kdf": { "name": "PBKDF2", "hash": "SHA-256", "iterations": 600000, "salt": "<Base64 16바이트>" },
  "check": { "iv": "<Base64 12바이트>", "data": "<Base64>" } }
```
봉투 (`settings.json`, `transactions/YYYY-MM.json`):
```json
{ "schemaVersion": 2, "enc": "AES-GCM", "iv": "<Base64 12바이트>", "data": "<Base64, 태그 포함>" }
```
- 키 = PBKDF2-SHA256(`YYYY-MM-DD|코드 16자(하이픈 없음, 대문자)`, salt, iterations) → AES-256-GCM. `iterations` 는 600,000~5,000,000 만 받는다.
- `check` 는 고정 문구를 AAD `vault.json` 으로 암호화한 값. 봉투는 쓸 때마다 새 IV, AAD = 파일 경로(다른 달 파일로 바꿔치기하면 풀리지 않음).
- 봉투를 풀면 §3·§6 형식 그대로이고 안쪽 `schemaVersion` 은 1. localStorage 와 백업 파일은 평문 그대로다.
- 이전: 별도 변환 없음. vault 를 만든 폰이 평문 파일을 받아 병합한 뒤 봉투로 다시 올린다(`settings.json` 먼저). 0.4.x 앱은 봉투의 `schemaVersion: 2` 를 보고 저장을 멈춘다.
- 암호화 후에도 보이는 것: 파일 이름(월), 대략의 크기, 저장 시각, 커밋 메시지의 사용자(husband/wife), 암호화 전 커밋의 평문.

기기 전용(`ab:v1:device`, 백업·격리·로그 제외):
- `vault`: `{ repo, date, code, key, sha, pending }`. `key` = 파생 키(Base64). `sha` = 이 키로 확인한 vault.json 의 sha. `pending` = 원격에 올라간 것을 아직 확인하지 못한 vault.json 내용(최초 생성 중단분, 확인되면 null). 연결 해제·리포(브랜치) 변경 시 삭제.
- `sync.vault`: `"none"`(vault 없음 확인) \| `"locked"` \| `"on"` \| null(모름). `locked`/`on` 이었던 연결은 vault.json 이 사라져도 평문으로 돌아가지 않는다.
- `sync.enc`: 경로별로 봉투임을 확인한 blob sha. 목록의 sha 와 다르면 다시 받고, 평문이면 봉투로 다시 올린다.
- `sync.plainLeft`: 아직 암호문으로 확인하지 못한 원격 파일 경로. `[]` 일 때만 화면에 "암호화됨", null 이면 미확인("마무리 중").
- `sync.codeDropped`: 만들던 코드를 버린 이유(`"taken"` \| `"lost"`). 잠금을 풀 때까지 안내.
- `vaultUsed`: 이 폰에서 암호화를 쓴 적 있음(연결 해제 후에도 유지). 이 값이 있는 폰이 다른 리포에 연결하면 `sync.holdPlain: true` 가 되어, 암호화를 시작하거나 "암호화 없이 올리기"를 고를 때까지 평문을 올리지 않는다(받기는 한다).
- device 는 쓰기 직전에 항상 localStorage 에서 다시 읽는다. 다른 탭이 옛 값으로 키를 지우면 동기화 중인 탭이 되살리고, 못 하면 암호문을 올리지 않는다.
- `vaultLaterAt`: 배너 "나중에" 를 누른 시각(7일 숨김).

## 12. 연결 QR (Sprint 5, B-043 · v0.7.0)
코드: `src/qr/payload.js`(형식·검증), `src/qr/codec.js`(그리기·판독), `src/ui/qrshare.js`(보여 주는 폰), `src/ui/qrjoin.js`(새 폰). 저장 스키마는 바뀌지 않는다(`schemaVersion` 그대로).

```
abook-link:<형식 버전 1>:<owner>:<repo>:<branch>:<토큰>:<암호화 코드 16자 또는 빈 값>:<h|w 또는 빈 값>
```
- 마지막 칸은 새 폰의 사용자 추천(보여 준 폰의 상대방). 새 폰에서 이미 고른 사용자가 있으면 그 값이 우선.
- **비밀 취급**: 토큰과 코드가 평문이라 비밀번호와 같다. 만료시킬 수 없다. 화면에 60초만 그리고, 앱이 뒤로 가면 바로 지운다. localStorage·백업·동기화·콘솔·URL·오류 문구에 남기지 않는다.
- **결혼기념일, 파생 키, vault 의 sha 는 넣지 않는다.** 새 폰이 코드와 기념일로 키를 다시 만든다. 이것은 우연히 본 사람을 막는 정도다.
- **유출 시**: QR 이 유출되면 토큰으로 `vault.json` 과 내역 파일을 받고, 코드에 날짜를 하나씩 대입해 기념일을 맞힐 수 있다(가짜 값 실측: 맥 1대로 30년치가 4분 안팎). 즉 **내역까지 읽힌다고 본다**. 토큰 폐기와 암호화 코드 교체가 **둘 다** 필요하고, 이미 받아 간 파일은 막을 수 없다. 앱에는 코드를 새로 만들어 다시 암호화하는 기능이 없다. 지금은 새 비공개 리포로 옮겨 암호화를 다시 시작해야 한다(docs/sync-setup.md).
- 암호화하지 않은 리포는 코드가 빈 값이고 기념일을 묻지 않는다. QR 을 만든 뒤 암호화 상태가 바뀌었으면 저장하지 않고 다시 찍게 한다.
- 읽은 값은 신뢰하지 않는다: 최대 500자, 칸 수·리포 이름·브랜치·토큰·코드 형식이 모두 맞아야 한다. 형식 버전이 더 높으면 앱 업데이트를 안내한다.
- 새 폰은 리포(비공개·권한)와 기념일을 확인한 뒤에만 `github`·`vault`·`me` 를 localStorage 쓰기 한 번으로 저장한다(`store.linkDevice`, 실패하면 이전 상태 그대로). 이후는 §7 "첫 연결"과 같아서 폰에만 있던 내역은 병합된다.

## 사용자 확인 필요
1. **환불/취소 처리** — v1은 금액을 양수만 허용합니다. 환불은 원거래를 수정/삭제하거나, 수입 "기타수입"으로 기록하는 방식을 가정했습니다. 괜찮을까요? *기본값: 원거래 수정·삭제 권장*
2. **월 예산** — 매달 동일한 예산 1세트로 시작해도 될까요? *기본값: 동일 예산, 카테고리별 예산은 선택*
