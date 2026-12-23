# 의사결정 기록

| 날짜 | 결정 | 근거 |
|---|---|---|
| 2026-12-20 | 앱 리포 `yoonwooseong/account-book` 은 **공개**, GitHub Pages로 배포 | GitHub Free에서 Pages는 공개 리포만 가능. 실데이터는 앱 리포에 넣지 않음 |
| 2026-12-20 | 데이터 동기화 권한은 **B안**: 데이터 리포(비공개) 소유자 1명의 Fine-grained PAT를 두 기기에 공유 | 사용자 결정. collaborator + 개인 Fine-grained PAT 조합은 쓰기 불가 가능성 (prd.md §8.2) |
| 2026-12-20 | 사용자 확인 질문은 기획 기본값으로 확정 (Sprint 1 동기화 없음, 부부 간 이체 미기록 등) | 사용자 지시 |
| 2026-12-20 | 동기화 리포 입력란 기본 제안값 `yoonwooseong/account-book-data` 허용 (B-007 "하드코딩 없음"의 예외 — 비밀값 아님, 사용자 편의, 수정 가능) | 메인 세션 판단, 계정명은 API(/user)로 확인 |
| 2026-12-20 | 동기화 pull 은 `GET /contents/transactions` 목록의 sha 비교로 **바뀐 월만** 받는다 (prd §7.3 "이번 달·직전 달" 방식 대체) | 호출 수 감소 + 과거 달 수정도 전파 (sprint-2) |
| 2026-12-20 | 이 기기의 **첫 연결 때는 원격 settings 를 우선** 채택 | Sprint 1 리뷰 🟢-1. 새 기기에서 이름을 먼저 바꾸면 공유 설정을 덮어쓰는 문제 방지 |
| 2026-12-20 | 내역 날짜 헤더 합계는 **필터 적용 결과 기준 유지** | Sprint 1 리뷰 🟢-4, 의도된 동작 |
| 2026-12-20 | 캡쳐 이미지 자동 등록: **기본 = iOS 라이브 텍스트 복사 → 붙여넣기 파서, 선택 = Claude API 비전(사용자 본인 키, 기본 claude-haiku-5-5)**. Tesseract.js·Cloud Vision 제외 | import-research "이미지 자동 등록". 비용·보안·오프라인 기준. 사용자 확인 대기(기본값으로 진행) |
| 2026-12-20 | 붙여넣기·AI 불러오기 거래는 기존 `source:"paste"` 를 사용, 거래 스키마 변경 없음(schemaVersion 1 유지) | 구버전 앱과의 호환. `settings.rules` 항목 형식과 device `ai` 만 추가 |
| 2026-12-20 | 반복 거래(B-013)를 Sprint 3 → Sprint 4 로 이동 | 사용자 새 요청(캡쳐 등록)을 Sprint 3 에 배정 |
| 2026-12-21 | **[확정 2026-12-21: 사용자 우선순위 지시·기본값, Groq CORS 실측 통과]** 사진 자동 인식(Sprint 3.5, v0.4.0): **1순위 = Groq 무료 플랜 `qwen/qwen3.8-27b` 비전(사용자 본인 무료 키, strict JSON 스키마, claude.js 지시문·재검증 재사용)**, **폴백 = 기기 안 OCR(PaddleOCR PP-OCRv5 한국어, WASM, 자체 호스팅) → 기존 parsePaste**, 게이트 실패 시 Tesseract.js 7.0.0 kor. 설정 기본 방식 "자동"(Groq → Claude → 기기 안 → 라이브 텍스트), AI 실패 시 자동 전환하지 않고 1탭 선택 | 사용자 우선순위(무료 AI → 오픈소스 → 무료 OCR). Groq 무료는 기본 비보존·ZDR 가능·카드 없음(키 유출해도 요금 0). Groq CORS 실측 통과(204, ACAO *), 막히면 기기 안 OCR 이 기본 경로. import-research "무료 자동 인식" |
| 2026-12-21 | **[확정 2026-12-21: 사용자 우선순위 지시·기본값, Groq CORS 실측 통과]** Gemini 무료 티어 제외 | 무료 입력은 제품 개선·사람 검토에 쓰이고 약관이 "무료 서비스에 개인정보 제출 금지". 금융 캡쳐와 충돌. 사용자가 원하면 B-037(보류)로만 |
| 2026-12-21 | 기기 안 OCR 자원은 외부 CDN 이 아닌 앱 리포 `vendor/ocr/` 에 버전·SHA-256·라이선스와 함께 자체 호스팅, 지연 로딩·별도 캐시(`ab-ocr-v1`) | CLAUDE.md "외부 CDN 최소화·버전 고정", 금융 사진 처리 코드의 공급망 위험, Baidu BOS 가용성 |

## B안 운영 메모 (Sprint 2 기획 시 반영)
- 토큰은 데이터 리포 1개만, 권한 Contents read/write 만, 만료 기한 설정(예: 1년) 권장.
- 같은 토큰이라 GitHub 커밋 작성자로는 누가 썼는지 구분 불가 → 거래의 `createdBy`(기기 사용자 설정)로 구분.
- 기기 분실 시 토큰 폐기 후 재발급 절차를 설정 화면 도움말에 안내.
- 토큰 공유 방법(두 번째 기기 등록): 설정 화면에서 직접 붙여넣기. QR/링크로 토큰 전달 기능은 만들지 않음(유출 위험).

## GitHub Contents API 실측 결과 (2026-12-20, 메인 세션이 실제 호출로 확인)
- 데이터 리포 `yoonwooseong/account-book-data` 생성 완료 (비공개, main 브랜치, README 있음).
- `PUT` 새 파일(sha 없음) → 201, 올바른 sha로 수정 → 200.
- **오래된 sha로 PUT → 409** (`... does not match <sha>`). 충돌 감지는 409 기준.
- 이미 있는 파일을 sha 없이 PUT → **422** (409가 아님!). 둘 다 "다시 받아와 병합" 경로로 처리할 것.
- 없는 파일 GET → 404 (빈 달로 취급).
- CORS: `access-control-allow-origin: *` → GitHub Pages에서 직접 호출 가능.
- **GET 응답이 `cache-control: private, max-age=60`** → 브라우저 캐시로 최대 60초 옛 sha를 받아 409가 반복될 수 있음. fetch에 `cache: 'no-store'` 필수.
- DELETE는 sha 필요, 200.
