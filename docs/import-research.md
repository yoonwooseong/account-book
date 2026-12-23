# 내역 불러오기 방식 검토

- 작성: 기획(planner) · 2026-12-20
- 목적: "편하게 내역 불러오는 방식"을 서버 없는 구조(GitHub Pages + GitHub Contents API) 안에서 찾고, 단계별 도입 순서를 정한다.
- 주의: 카드사·은행 메뉴 명칭과 요금은 자주 바뀐다. 아래 출처는 대부분 2024~2026년 블로그·기사·공식 도움말이며, **실제 계정으로 확인이 필요한 항목은 ⚠️ 로 표시**했다.

---

## 결론 먼저 (TL;DR)
1. **MVP(Sprint 1)는 "수동 빠른 입력"** — 최근 항목·자주 쓰는 카테고리 재사용으로 탭 수를 최소화. 다른 모든 방식도 결국 "확인·분류" 화면이 필요하므로 이 화면이 기반.
2. **가장 효과 대비 비용이 좋은 것은 "붙여넣기 파싱(d)"** — 서버·토큰·외부 라이브러리 없이, 카드 문자/알림톡을 여러 건 한 번에 붙여 넣어 등록.
3. **자동화의 정점은 "아이폰 단축어 + 카드 승인 문자(c)"** — 문자 수신 시 단축어가 데이터 리포 `inbox/`에 파일 1개를 새로 만드는 방식(충돌 없음). 단, **카드사가 SMS를 유료화(월 200~300원)하고 무료 앱푸시로 유도** 중이며, iOS 단축어는 **앱 푸시·카카오톡 알림을 트리거로 쓸 수 없다**. → SMS를 받는 카드에만 적용.
4. **월말 일괄 정리는 "파일 업로드(b)"** — 특히 **뱅크샐러드 '데이터 내보내기'(최근 1년, 엑셀)** 가 모든 카드·계좌를 한 파일로 모아줘서 카드사별 양식 대응보다 효율적. 카드사 파일은 프리셋 매핑으로 보조.
5. **오픈뱅킹/마이데이터 API(e)는 불가** — 허가받은 사업자·이용기관 전용. 제외.
6. **캡쳐 이미지 자동 등록(2026-12-20 추가)** — 기본은 iOS 라이브 텍스트 복사 → 붙여넣기 파서(d와 같은 부품). 선택 기능으로 Claude API 비전(사용자 본인 키). 상세는 아래 [이미지 자동 등록](#이미지-자동-등록-2026-12-20-추가).
7. **무료 자동 인식(2026-12-21 추가, Sprint 3.5 제안)** — "직접 복사 없이" 자동 인식하라는 사용자 요청. **1순위 = Groq 무료 플랜 비전(사용자 본인 무료 키)**, **폴백 = 기기 안 PaddleOCR(한국어 PP-OCRv5) → 기존 파서**. Gemini 무료 티어는 약관이 개인정보 제출을 금지하고 사람이 검토할 수 있어 제외를 제안한다. 상세는 아래 [무료 자동 인식 (Sprint 3.5)](#무료-자동-인식-sprint-35).

---

## 후보별 상세

### a) 수동 빠른 입력
- 방식: ＋ → 금액 키패드 → 카테고리 칩 1탭 → 저장. 기본값(오늘·지출·이 기기 사용자) 자동.
- 편의 장치
  - **최근 항목 5개** 칩: 탭하면 카테고리·메모·금액 그대로 채움(예: "회사 앞 카페 4,500").
  - 카테고리 칩은 **최근 30일 사용 빈도 순** 정렬.
  - **템플릿/즐겨찾기**(Should): "관리비", "적금 50만" 같은 고정 항목 1탭 등록.
  - **반복 거래 자동 생성**(Should, B-013): 매달 25일 월세처럼 고정 항목을 월 첫 실행 시 자동 생성 → 고정비는 사실상 입력 0회.
  - 홈 화면 PWA 바로가기: `manifest`의 `shortcuts`는 iOS에서 지원이 불확실 → 대신 `?action=add` URL을 단축어/위젯에서 열기(⚠️ 실기기 확인).
- 판단: 구현 쉬움, 리스크 없음, 모든 다른 방식의 기반. **MVP 필수.**

### b) 카드사/은행 내역 파일(엑셀·CSV) 업로드 후 매핑
조사 결과 (개인 일반 이용내역 메뉴 경로는 블로그마다 다르고 상당수가 "개인사업자/세금신고용" 메뉴로 안내됨 ⚠️):

| 기관 | 내보내기 | 형식 | 비고 / 출처 |
|------|---------|------|-----------|
| 신한카드 | 홈페이지 마이 → 이용내역 → (개인사업자) → 엑셀 저장 | xls/xlsx | [택스메디센터 가이드](https://guide.taxmedicenter.com/card-statement-download/), [세이브택스](https://www.save-tax.co.kr/help/부가세-카드-사용-내역-다운로드-받는-방법) |
| 삼성카드 | 홈페이지 마이 → 이용내역 → (개인사업자) → 다운로드 | xls | 위 출처 동일, [브런치 — 삼성카드 이용내역](https://brunch.co.kr/@preyforearth/345) |
| KB국민카드 | My KB → 개인사업자 → 조회 → 인쇄·저장(엑셀) | xls | 위 출처 동일 |
| 현대카드 | My Account → (개인사업자) → 조회 → 엑셀 저장 | xls | [잡가이버 — 1년치 사용내역](https://jab-guyver.co.kr/6593) |
| 롯데카드 | MY → 세금신고용 이용내역 → 조회 → 다운로드 (PC·모바일) | xls | [롯데카드 1년 엑셀 내려받기](https://icems2021.com/2025/10/18/%EB%A1%AF%EB%8D%B0%EC%B9%B4%EB%93%9C-%EC%82%AC%EC%9A%A9%EB%82%B4%EC%97%AD-%EC%A1%B0%ED%9A%8C-%EB%B0%A9%EB%B2%95-%EB%B0%8F-1%EB%85%84-%EB%8D%B0%EC%9D%B4%ED%84%B0-%EC%97%91%EC%85%80-%EB%8B%A4%EC%9A%B4/) |
| 카카오뱅크 | 앱 → 계좌 → 거래내역 → 기간 선택 → **엑셀 파일 이메일 전송** | xlsx(이메일 첨부), 날짜 `YYYY.MM.DD HH:MM:SS` | [브런치 — 카카오뱅크 거래내역서](https://brunch.co.kr/@ssoxxl/472), [Lido — 은행 거래내역](https://www.lido.app/kr/eunhaeng-georaenaeyeok) |
| 토스뱅크 | 토스 앱 → 토스뱅크 계좌 → 관리 → 거래내역서 발급 → **PDF 또는 엑셀** 선택 | xlsx/PDF, 날짜 `YYYY-MM-DD` | [funissu — 토스뱅크 거래내역서](https://funissu.com/tossbank-transaction-history-print/), [오빠두엑셀 — AI 엑셀 가계부](https://www.oppadu.com/lesson/ai-%EC%97%91%EC%85%80-%EA%B0%80%EA%B3%84%EB%B6%80/) |

- 구현 포인트
  - CSV는 브라우저 기본 기능으로 파싱 가능. **xls/xlsx는 SheetJS 필요** — `xlsx.full.min.js`(구형 xls 포함은 full 빌드만), cdn.sheetjs.com 이 공식, 운영 시 파일을 내려받아 앱 리포에 버전 고정 보관 권장. ([SheetJS standalone 설치](https://git.sheetjs.com/sheetjs/docs.sheetjs.com/raw/commit/ae2a3e7177283fe32b2bd893c6e244224a4e4e34/docz/docs/02-installation/01-standalone.mdx))
  - 일부 카드사 "xls"는 실제로 HTML 테이블인 경우가 있음(경험적, ⚠️) → SheetJS로 대부분 열리지만 실제 파일로 검증 필요.
  - 매핑 화면: 열 선택(날짜/가맹점/금액/승인·취소) → **카드사별 프리셋 저장**(settings).
  - **취소 거래**가 별도 행(음수 또는 "취소" 표기)으로 나옴 → 원거래와 상계하여 둘 다 제외.
  - 중복 방지: `date + amount + 정규화한 가맹점명` 으로 기존 거래와 비교 → 미리보기에서 "중복 의심" 표시.
  - 아이폰에서도 파일 앱/메일 첨부에서 `<input type=file>`로 선택 가능.
- 판단: 월말 일괄 정리에 강력. 카드사 양식이 제각각이고 바뀔 수 있다는 유지보수 리스크. → 범용 매퍼 + 프리셋.

### c) 아이폰 단축어(Shortcuts) — 카드 승인 문자 자동화
**가능 여부 확인**
- 단축어 개인 자동화 트리거에 **"메시지"(특정 발신자/특정 단어 포함)** 가 있다.
- Apple 공식 도움말(현행)은 **"메시지" 자동화를 확인 없이 자동 실행 가능한 목록에 포함**하고, "실행 전에 묻기" 해제 및 개별 동작의 자동 실행 허용이 필요할 수 있다고 안내. ([Apple — Add automations in Shortcuts](https://support.apple.com/guide/shortcuts/apdfbdbd7123/ios))
  - 과거(iOS 16 이전) 문서는 메시지를 자동 실행 불가로 분류했고, iOS 17 이후 자동 실행 가능해졌다는 사용기가 있음. ([sspai — iOS 17 문자 트리거 재확인 불필요](https://sspai.com/post/80568))
  - 다만 iOS 17에서 "즉시 실행"을 골라도 확인 창이 뜬다는 보고도 있음(주로 **메시지 보내기** 동작 관련). ([Apple Community 252615421](https://discussions.apple.com/thread/252615421), [Apple Community 255161843](https://discussions.apple.com/thread/255161843)) → 우리 용도(**URL 요청**)는 실기기 검증 필수 ⚠️
- 단축어의 **"URL의 콘텐츠 가져오기"** 동작으로 임의 HTTP 요청(PUT, 헤더, JSON 본문) 가능 → GitHub API 직접 호출 가능.
- ❗ **iOS 단축어에는 "앱 알림 수신" 트리거가 없다** → 카드사 앱 푸시, 카카오톡 알림톡으로 오는 승인 알림은 자동화 불가.

**카드사 SMS 현황 (앱푸시 전환 추세)**
- 신한카드: 승인 알림을 신한 SOL페이(구 FAN) 앱 푸시로 제공, SMS는 유료(월 200~300원, 자료마다 상이 ⚠️). ([인사이트 기사](https://www.insight.co.kr/news/145678), [익스트림매뉴얼 — 신한카드 문자알림](https://extrememanual.net/34722))
- KB국민카드: **KB Pay 앱 PUSH 무료 / SMS 월 300원**. ([KB국민카드 카드사용알림](https://m.kbcard.com/SVC/DVIEW/MSBMCXHIASVC0026))
- 하나카드: 카카오톡 또는 SMS 선택, 월 300원. ([하나카드 이용알림](https://www.hanacard.co.kr/OPY15000000M.web?schID=pcd))
- 삼성카드: SMS·카카오톡 선택 신청 가능. ([익스트림매뉴얼 — 삼성카드 결제 알림](https://extrememanual.net/38027))
- 정부 방침: 정보성 메시지의 SMS → 알림톡 전환 논의, 카드사 알림톡 발송 제한 완화 논의. ([비즈워치 2024-09](https://news.bizwatch.co.kr/article/finance/2024/09/05/0038), [비즈워치 2024-04](https://news.bizwatch.co.kr/article/finance/2024/04/16/0013))
- 결론: **SMS 승인알림은 아직 신청 가능하나 대부분 유료(월 200~300원/카드)**. 카드 1~2장(주로 쓰는 공동카드)만 SMS로 받는 것이 현실적.

**설계안 비교**
| 안 | 흐름 | 장점 | 단점 |
|----|------|------|------|
| **c1. inbox 파일 생성 (권장)** | 문자 수신 → 정규식으로 금액·가맹점·일시 추출 → `PUT /repos/{org}/{data}/contents/inbox/{타임스탬프-랜덤}.json` (**새 파일이라 sha 불필요 → 충돌 없음**) → 앱이 동기화 시 inbox 목록 읽어 "미분류 n건" 검토 큐에 표시 → 확정 시 월 파일로 이동, inbox 파일 삭제 | 완전 자동(문자 오면 끝), 앱을 열 필요 없음, 동시성 안전 | 단축어 안에 토큰 저장 필요(유출 주의), Base64 인코딩 등 단축어 구성 다소 복잡 → **우리가 완성 단축어 + 설치 가이드 제공** |
| c2. 월 파일에 직접 커밋 | GET → 디코드 → JSON 추가 → PUT(sha) | 앱 처리 불필요 | 단축어에서 JSON 병합·sha 충돌 재시도가 사실상 불가 → **비권장** |
| c3. 앱 URL로 전달 | 단축어가 `https://…/?add&amount=12000&memo=스타벅스` 열기 → 앱이 입력폼 프리필 | 토큰 불필요, 구현 쉬움 | URL은 **Safari로 열려 홈 화면 PWA와 저장소가 분리**됨([WebKit Bug 181849](https://bugs.webkit.org/show_bug.cgi?id=181849)) → 동기화 설정이 안 된 Safari에선 데이터 고립. 매번 화면이 떠서 자동화가 아님 |

- c1 문자 파싱 예(카드사별 포맷 다름, 정규식 프리셋 필요 ⚠️):
  `[Web발신] 신한카드(1234)승인 홍*동 12,000원(일시불)12/20 12:34 스타벅스` → 금액 `([\d,]+)원`, 일시 `(\d{2}/\d{2} \d{2}:\d{2})`, 가맹점 = 나머지 꼬리.
  파싱이 애매하면 원문(`raw`)만 넣고 앱에서 파싱(앱 쪽 파서를 d안과 공유 → 단축어는 단순하게 "원문 그대로 업로드" 가 가장 견고). **→ 기획 결정: 단축어는 원문+수신시각만 업로드, 파싱은 앱에서.**
- 판단: 자동화 효과 최대. 동기화(Sprint 2) 이후 가능. 실기기 검증 리스크 있음.

### d) 문자/알림 복사 → 붙여넣기 파싱
- 방식: 메시지 앱/카카오톡에서 승인 알림 여러 건을 길게 눌러 복사 → 앱 "붙여넣기" 텍스트 영역에 붙임 → 앱이 줄/블록 단위로 쪼개 금액·일시·가맹점·카드사 추출 → 미리보기 → 카테고리 지정 → 일괄 저장.
- 장점: **서버·토큰·외부 라이브러리 불필요**, 문자/알림톡/은행 입출금 알림 모두 대응, 동기화 전 Sprint에서도 가능, c1과 파서 공유.
- 한계: 앱 푸시 알림은 텍스트 복사가 어려움(알림센터에서 복사 불가) → 카드사 앱 내 이용내역 화면 텍스트를 복사하는 방식은 앱마다 다름 ⚠️.
- 가맹점명 → 카테고리 **자동 추천 규칙**(예: "스타벅스|투썸|메가커피" → cafe; 한 번 지정하면 학습해서 settings에 저장)을 같이 넣으면 효과 큼.
- 판단: 구현 중간, 리스크 낮음. **두 번째로 도입.**

### e) 오픈뱅킹 / 마이데이터 API
- 금융결제원 오픈뱅킹 이용기관은 **핀테크 기업(전자금융업자 등) 대상**이며 이용신청 → 승인 → 보안점검 → 이용계약 절차를 거친다. ([금융위원회 오픈뱅킹 설명회 자료](https://www.fsc.go.kr/po010103/73746))
- 마이데이터(본인신용정보관리업)는 금융위원회 **허가 사업자**만 정보 수신 가능.
- 두 경우 모두 **서버(콜백, 키 보관)와 법인/허가가 전제** → 개인이 서버 없이 쓰는 것은 **불가**. 제외.
- 우회: 이미 허가를 받은 앱(뱅크샐러드·토스 등)이 모은 데이터를 **그 앱의 내보내기**로 받는 것 → f안.

### f) 기타 — 가계부 앱 내보내기 활용
- **뱅크샐러드**: 설정 → **데이터 내보내기 → 파일로 받기** → 이메일로 **최근 1년 엑셀**(비밀번호 설정) 수신. 시트 "뱅샐현황", "가계부 내역". 마이데이터로 **두 사람의 모든 카드·계좌가 이미 합쳐져 분류까지 된 상태**라 가장 효율적인 대량 불러오기 소스. ([뱅크샐러드 — 가계부 엑셀](https://www.banksalad.com/articles/%EA%B0%80%EA%B3%84%EB%B6%80-%EC%97%91%EC%85%80-%EC%96%B4%ED%94%8C-%EC%B6%94%EC%B2%9C-%EC%96%91%EC%8B%9D), [얼루어코리아 기사](https://www.allurekorea.com/?p=145493), [foxcg — 뱅크샐러드 vs 토스](https://foxcg.com/banksalad-vs-toss-budget/))
  - 한계: 1년 단위·이메일 수동, 엑셀 비밀번호 → SheetJS에서 **암호 걸린 xlsx 열기 지원 여부 확인 필요 ⚠️**(안 되면 사용자가 엑셀/Numbers에서 암호 해제 후 업로드).
  - 부부가 각자 뱅크샐러드를 쓰면 파일 2개 → member를 파일 단위로 지정해 업로드.
- **토스 가계부/소비 내역**: 내보내기 기능 공식 확인 못 함 ⚠️.
- **카카오페이 '카드영수증'**: 카카오톡으로 승인내역 제공 — 복사 붙여넣기(d)로만 활용 가능. ([카카오 — 카드영수증](https://www.kakaocorp.com/page/detail/8651))
- **홈택스 연말정산 간소화 신용카드 내역**: 연 단위·합계 위주라 가계부용으로 부적합.

---

## 비교표

| 후보 | 편의성 | 자동화 정도 | 구현 난이도 | 서버 필요 | 주요 리스크 |
|------|-------|-----------|-----------|----------|-----------|
| a) 수동 빠른 입력 | ★★★ (건당 5~10초) | 없음 (최근항목·반복거래로 보완) | 하 | 불필요 | 입력 누락(귀찮음) |
| b) 카드사/은행 파일 업로드 | ★★★ (월 1회 몰아서) | 반자동 | 중~상 (SheetJS, 매핑, 중복·취소 처리) | 불필요 | 양식 변경, 개인 이용내역 메뉴 경로 불명확, 카드사마다 로그인·다운로드 수고 |
| c) 단축어 + 승인 SMS (c1 inbox) | ★★★★★ (무입력) | 완전 자동 수집 + 앱에서 분류만 | 중 (앱: inbox 처리 / 단축어 제작·가이드) | 불필요 (GitHub API) | SMS 유료화·앱푸시 전환, iOS 자동실행 확인창 가능성, 단축어 내 토큰 유출 |
| d) 복사-붙여넣기 파싱 | ★★★★ (여러 건 한 번에) | 반자동 | 중 (파서·카테고리 추천) | 불필요 | 문자 포맷 다양성, 앱푸시는 복사 불가 |
| e) 오픈뱅킹/마이데이터 | (불가) | — | 매우 상 | **필요 + 허가** | 법적·기술적으로 개인 불가 |
| f) 뱅크샐러드 내보내기 업로드 | ★★★★ (전 카드·계좌 한 파일) | 반자동 | 중 (b 인프라 재사용 + 전용 프리셋) | 불필요 | 1년 단위·암호 xlsx, 앱 정책 변경 |

---

## 단계별 추천 로드맵

| 단계 | 스프린트 | 도입 | 이유 |
|------|---------|------|------|
| 0 | **Sprint 1** | a) 수동 빠른 입력 (기본값·최근 카테고리 정렬·최근 항목 재사용) | 기반 화면, 리스크 0 |
| 1 | Sprint 2 | (불러오기 아님) GitHub 동기화 | c1이 동기화를 전제로 함 |
| 2 | **Sprint 3** | d) 붙여넣기 파싱(문자·라이브 텍스트) + 가맹점→카테고리 추천 규칙 + "검토 큐" 화면 + **캡쳐 이미지 Claude 비전(BYOK, 선택)** | 파서·검토 큐를 c1, b와 공유. 사용자 새 요청(캡쳐 자동 등록) 반영 |
| 3 | **Sprint 4** | 반복(고정) 거래 + c1) 단축어 inbox 수집 (단축어 배포 파일 + 설치 가이드 + 앱 inbox 처리) | 파서·검토 큐 재사용, 자동화 체감 최대 |
| 4 | Sprint 5 | f) 뱅크샐러드 엑셀 + b) 카드사/은행 파일 업로드 (SheetJS, 매핑 프리셋, 중복·취소 처리) | 초기 과거 내역 대량 이관 & 월말 대조용 |
| 상시 | Sprint 4~ | 반복(고정) 거래 자동 생성 | 고정비 입력 0회 (Sprint 3 가 캡쳐 등록으로 차서 1스프린트 연기) |

- 사용자가 **뱅크샐러드를 이미 쓰고 있다면** f를 Sprint 3으로 당기는 것을 권장(과거 1년치 즉시 이관 효과). → 아래 Q2.

## 검증이 필요한 항목 (개발/사용자 실기기)
1. iOS 최신 버전에서 "메시지" 자동화 + "URL의 콘텐츠 가져오기"(PUT)가 **확인 창 없이** 실행되는지 (잠금 상태 포함).
2. 실제 사용 카드의 승인 SMS 원문 포맷 3~5건 샘플 (개인정보는 마스킹).
3. 카드사 개인 이용내역 엑셀 실제 파일 1개씩(헤더 행 구조 확인용, 금액·가맹점 마스킹 가능).
4. SheetJS가 뱅크샐러드 암호 xlsx를 여는지.

---

## 이미지 자동 등록 (2026-12-20 추가)

- 배경: 사용자 새 요청. **영수증 사진이나 토스 거래내역 같은 캡쳐 이미지를 올리면 자동으로 가계부에 넣고 싶다.**
- 제약: 서버 없음, 빌드 없음, 외부 CDN 최소화. 앱 리포는 **공개**라서 앱 코드에 어떤 키도 넣을 수 없다.
- 조사 기준: Claude API 는 공식 문서(platform.claude.com, docs.claude.com 이 리다이렉트됨)에서 확인한 내용만 적었다. 2026-12-20 기준이다.

### 결론 먼저
1. **기본 경로 = (a) iOS 라이브 텍스트 → 붙여넣기 → 규칙 파서.** 무료, 키 없음, 오프라인에서 동작하고 **한국어를 공식 지원**한다. Sprint 3 의 붙여넣기 파서(B-011)를 그대로 쓴다.
2. **선택 경로 = (c) Claude API 비전(BYOK, 사용자 본인 키).** 이미지를 바로 고르면 거래 목록이 나온다. 기본 모델은 `claude-haiku-5-5` 이고, 캡쳐 1장에 **약 2원 안팎**(아래 계산)이다. 키가 있는 기기에서만 켜지고, 키가 없으면 (a) 만 보인다.
3. **(b) Tesseract.js 는 채택하지 않는다.** 한국어 데이터와 WASM 코어를 합쳐 수 MB 를 받아야 하고, iOS Safari 에서 멈춤 이력이 있다. 정확도도 라이브 텍스트보다 낫다는 근거가 없다.
4. **(d) Google Cloud Vision 등 키 기반 OCR 은 채택하지 않는다.** 브라우저에 키가 노출되는 문제는 (c) 와 같은데, 결과가 "텍스트"뿐이라 파서가 또 필요하다. 그래서 (c) 보다 이점이 없다.
5. 어느 방식이든 **이미지/텍스트 → 후보 거래 목록 → 사용자가 확인·수정 → 일괄 저장** 흐름을 거친다. 자동으로 바로 저장하지 않는다.

### a) iOS 라이브 텍스트 → 붙여넣기 → 규칙 기반 파서
- **방법**: 사진 앱에서 캡쳐를 열고 우하단 **라이브 텍스트 버튼** → **모두 선택** → 복사 → 앱 "붙여넣기" 칸에 붙인다. 카메라 앱과 스크린샷에서도 된다. 설정 > 일반 > 언어 및 지역 > 라이브 텍스트를 켜야 한다. 기기 요건은 iPhone XS/XR 이후, iOS 15 이상이다. ([Apple — Copy and translate text from photos](https://support.apple.com/120004))
- **한국어 지원**: Apple 기능 지원 표의 Live Text 언어 목록에 **Korean 이 포함**되어 있다. ([Apple — iOS feature availability](https://www.apple.com/ios/feature-availability/))
- **PC**: macOS 의 미리보기·사진 앱에도 라이브 텍스트가 있어서 같은 흐름이 된다(⚠️ 메뉴 이름은 실기기 확인).
- **장점**: 비용 0, 키 0, 외부 라이브러리 0, 오프라인 동작, 이미지가 기기 밖으로 나가지 않는다(개인정보 측면 최선). Sprint 3 의 붙여넣기 파서·검토 화면을 그대로 쓴다.
- **단점·리스크**
  - 사용자 동작이 3~4번 더 필요하다(라이브 텍스트 → 모두 선택 → 복사 → 앱 전환·붙여넣기).
  - 목록형 화면(토스 거래내역)은 복사 결과의 **줄 순서가 화면과 다를 수 있다**. 예를 들어 가맹점 열과 금액 열이 따로 묶여 나올 수 있다 ⚠️. 그래서 파서는 "한 줄 = 한 건" 을 가정하면 안 되고, **날짜 헤더 / 이름 줄 / 금액 줄** 의 블록 패턴을 처리해야 한다. 실제 캡쳐에서 복사한 텍스트 샘플이 반드시 필요하다.
  - 앱마다 화면 문구와 형식이 바뀔 수 있다 → 파서는 프리셋 + "인식 실패 줄은 원문 그대로 표시".
- **판단**: **기본 경로로 채택.** 비용·보안·오프라인 모두 최선이고 Sprint 3 의 기존 계획(B-011)과 같은 부품을 쓴다.

### b) Tesseract.js (브라우저 OCR)
- **버전**: npm 최신 태그 **7.0.0**(그 전 6.0.1, 6.0.0). ([jsDelivr 패키지 정보](https://data.jsdelivr.com/v1/packages/npm/tesseract.js), [GitHub naptha/tesseract.js](https://github.com/naptha/tesseract.js))
- **한국어 데이터 용량**: `@tesseract.js-data/kor` 패키지 기준 `4.0.0/kor.traineddata.gz` **약 6.95MB**, `4.0.0_best_int/kor.traineddata.gz` **약 1.57MB**. ([jsDelivr 파일 목록](https://data.jsdelivr.com/v1/packages/npm/@tesseract.js-data/kor@1.0.0?structure=flat)) 여기에 WASM 코어가 더 붙는다.
- **자체 호스팅**: `workerPath`, `corePath`, `langPath` 를 직접 지정할 수 있다. 다만 `corePath` 디렉터리에는 **코어 4종**(`tesseract-core(.wasm).js`, `-simd`, `-lstm`, `-simd-lstm`)이 모두 있어야 한다. 기본값은 jsDelivr CDN 이다. ([Local installation 문서](https://github.com/naptha/tesseract.js/blob/master/docs/local-installation.md)) → 공개 앱 리포에 수 MB 바이너리를 넣고, SW 캐시도 그만큼 커진다.
- **아이폰 Safari 성능**
  - iOS 17 / Safari 17 에서 Tesseract.js 엔진이 영수증 이미지 OCR 중 **멈추는 문제**가 벤치마크 팀에서 재현됐다(2023-09~10). 새 버전으로 우회했다. ([BenchmarkXPRT 블로그](https://principledtechnologies.com/benchmarkxprt/blog/tag/tesseract))
  - 워커 하나가 메모리를 많이 쓴다. 이미지를 자동으로 줄이지 않고, WASM 힙은 커지기만 하고 줄지 않는다는 이슈가 있다 → 큰 사진 1장으로 메모리가 크게 늘어날 수 있다. v6 에서 메모리 누수를 고쳤다고 한다. ([tesseract.js performance 문서](https://unpkg.com/tesseract.js@6.0.1/docs/performance.md), [GitHub 이슈 검색 결과](https://github.com/naptha/tesseract.js))
- **한국어 정확도**: Tesseract.js 한국어 정확도 공개 벤치마크는 찾지 못했다 ⚠️. 결과는 같은 설정의 Tesseract CLI 와 같다는 FAQ 만 있다. 직접 샘플로 재야 한다.
- **판단**: **제외.** 라이브 텍스트(a)가 같은 일을 무료·기기 내장·한국어 지원으로 해 준다. Tesseract 를 넣으면 용량·성능·유지보수 비용만 늘고, 결과가 텍스트라 (a) 와 같은 파서가 여전히 필요하다. 나중에 Windows/Android PC 사용이 생기면 다시 검토한다.

### c) Claude API 비전 — 브라우저에서 사용자 본인 키로 직접 호출(BYOK)
**공식 문서로 확인한 사실**
- **브라우저 직접 호출(CORS)**: 브라우저 요청은 `anthropic-dangerous-direct-browser-access: true` 헤더가 있어야 API 가 받는다. 레거시 ZDR, HIPAA readiness 가 켜진 조직은 헤더가 있어도 401(`CORS requests are not allowed for this Organization…`)로 막힌다. 공식 권고는 "브라우저가 아니라 자체 백엔드에서 호출"이다. ([Authentication — Browser-based applications](https://platform.claude.com/docs/en/manage-claude/authentication#browser-based-applications), [TypeScript SDK — Browser usage](https://platform.claude.com/docs/en/cli-sdks-libraries/sdks/typescript))
- **요청 헤더**: `x-api-key: <키>`(또는 `Authorization: Bearer <키>`, 둘 중 하나만), `anthropic-version: 2026-10-21`, `content-type: application/json`. 엔드포인트는 `POST https://api.anthropic.com/v1/messages`. ([API overview](https://platform.claude.com/docs/en/api/overview), [Developer API keys](https://platform.claude.com/docs/en/manage-claude/api-keys))
- **구조화 출력**: 요청에 `output_config.format = { "type": "json_schema", "schema": {...} }` 를 넣으면 응답 텍스트 블록이 스키마에 맞는 JSON 이 된다. **베타 헤더는 필요 없다**(옛 `output_format` 은 deprecated). `stop_reason` 이 `end_turn` 일 때만 파싱한다(거절이나 `max_tokens` 로 끊기면 스키마를 벗어날 수 있음). `claude-haiku-5-5`, `claude-sonnet-5-5` 모두 지원 목록에 있다. ([Structured outputs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs))
- **모델·가격**(입력/출력, 100만 토큰당)
  - `claude-haiku-5-5`: **$0.10 / $0.50**(프롬프트 10만 토큰 이하 기준, 초과 시 $0.50 / $2.50). 2026-10-07 출시, "분류·추출·라우팅" 용도, 가장 빠름, 은퇴는 2027-10-07 이후. ([Claude Haiku 5.5](https://platform.claude.com/docs/en/models/haiku-5-5/overview))
  - `claude-sonnet-5-5`: **$2 / $10**. ([Models overview](https://platform.claude.com/docs/en/about-claude/models/overview))
  - 최신 모델은 모두 이미지 입력을 지원한다. `temperature`·`top_p`·`top_k` 는 보내지 않는다(Haiku 5.5 안내). 적응형 사고가 기본으로 켜져 있고 `effort` 로 깊이를 조절한다.
- **이미지 제한·토큰 계산** ([Vision](https://platform.claude.com/docs/en/build-with-claude/vision))
  - 형식: JPEG/PNG/GIF/WebP. 1장 최대 8000×8000px, base64 기준 10MB. API 요청 1회에 여러 장 가능.
  - 토큰 = `⌈가로/28⌉ × ⌈세로/28⌉`. Claude 4.7 이후 모델은 **고해상도 등급**(긴 변 최대 2,576px, 최대 4,784 토큰)이고, 넘으면 자동으로 축소된다.
  - 문서 예시: 1000×1000 이미지는 Haiku 4.5 기준 1,000장당 약 $1.30.

**캡쳐 1장 비용 추정**(가정: 아이폰 캡쳐 1179×2556 → 43×92 = **약 3,956 이미지 토큰**, 지시문·카테고리 목록 약 1,000 토큰, 출력(JSON + 사고) 약 2,000 토큰, 환율 1,450원/$)
| 모델 | 입력 | 출력 | 1장 | 한 달 60장 |
|---|---|---|---|---|
| `claude-haiku-5-5` | 5,000 × $0.10/M = $0.0005 | 2,000 × $0.50/M = $0.001 | **≈ $0.0015 (약 2원)** | 약 130원 |
| `claude-sonnet-5-5` | 5,000 × $2/M = $0.01 | 2,000 × $10/M = $0.02 | **≈ $0.03 (약 44원)** | 약 2,600원 |
- 추정치다. 앱은 응답의 `usage`(input/output 토큰)로 **실제 비용을 계산해 보여 준다**. 사고 토큰 양에 따라 출력 비용이 달라진다.

**키 보관 위험과 완화**
- 위험: 키가 기기 localStorage 에 평문으로 저장된다. 앱에 XSS 가 생기거나 기기를 분실하면 키가 새어 나가 **요금이 청구될 수 있다**. 공식 문서도 브라우저 노출을 경고한다.
- 완화(필수)
  1. 앱 코드·앱 리포·데이터 리포·백업 파일에 키를 **절대 넣지 않는다**(device 전용, GitHub 토큰과 같은 규칙).
  2. 사용자에게 **전용 워크스페이스에 한정된 키** + **만료 기한**(예: 30일 프리셋 또는 원하는 날짜)으로 발급하라고 안내한다. Console 의 Spend limits 에서 **월 사용 한도**를 낮게 잡게 한다. 의심되면 Console API keys 페이지에서 **Disable/Delete**. ([Developer API keys — Key expiration, Keep a key safe](https://platform.claude.com/docs/en/manage-claude/api-keys), [API overview — Rate limits](https://platform.claude.com/docs/en/api/overview))
  3. CSP `connect-src` 에 `https://api.anthropic.com` 만 추가해서 다른 곳으로 데이터가 못 나가게 한다(Sprint 2 CSP 확장).
  4. 처음 켤 때 **동의 화면**: "캡쳐 이미지가 Anthropic API 로 전송됩니다. 계좌번호·카드번호가 보이면 가린 뒤 올리세요."
- 개인정보: 금융 캡쳐가 외부 API 로 나간다. (a) 경로는 기기 밖으로 나가지 않으므로 기본은 (a), (c) 는 **사용자가 켜야만** 동작한다.
- 미확인 ⚠️: 한국어 금융 캡쳐에서 Haiku 5.5 와 Sonnet 5.5 의 실제 정확도 차이. Sprint 3 스파이크에서 마스킹 샘플 5장으로 비교한다.

**판단**: **선택 기능으로 채택.** 비용이 사실상 무시할 수준이고 탭 수가 가장 적다(＋ → 사진 선택 → 확인 → 저장). 키 관리 부담이 있으니 기본값은 꺼짐이다.

### d) 기타 — Google Cloud Vision 등 OCR API
- **가격**: Text/Document Text Detection 은 월 1,000 유닛 무료, 이후 1,000 유닛당 $1.50. ([Cloud Vision pricing](https://cloud.google.com/vision/pricing))
- **브라우저 키 노출**: 브라우저용 키는 **HTTP referrer 제한 + API 제한**으로 묶는 것이 권장된다. 다만 referrer 는 브라우저 밖에서 위조할 수 있어서 키 보호 수단이 될 수 없다. 공개 페이지에 둔 키는 누구나 우리 출처(github.io)를 흉내 내 쓸 수 있다. 사용자마다 키를 입력하게 하면 (c) 와 같은 BYOK 구조가 된다. ([Adding restrictions to API keys](https://docs.cloud.google.com/api-keys/docs/add-restrictions-api-keys), [Google Maps Platform security guidance](https://developers.google.com/maps/api-security-best-practices))
- **결과물**: 텍스트(+좌표)만 준다 → 거래로 구조화하려면 (a) 와 같은 파서가 또 필요하다. 영수증 "합계" 찾기나 토스 목록 블록 해석은 여전히 우리 몫이다.
- 설정 부담: GCP 프로젝트, 결제 계정, API 사용 설정, 키 제한 설정 → (c) 보다 단계가 많다.
- **판단**: **제외.** (c) 보다 나은 점이 없다(키 노출 위험 같음, 구조화는 직접 해야 함). 다른 LLM 비전 API 도 BYOK 구조는 같다. 이번 범위에서는 Claude 하나만 지원한다.

### 비교표
| 방식 | 비용 | 키 | 한국어 | 아이폰 동작 | 탭 수(캡쳐 1장) | 결과 | 판단 |
|---|---|---|---|---|---|---|---|
| a) 라이브 텍스트 + 파서 | 0 | 없음 | 공식 지원 | OS 기능, 오프라인 | 많음(복사 3~4 + 앱 2~3) | 텍스트 → 파서 | **기본 채택** |
| b) Tesseract.js | 0 | 없음 | 정확도 미확인 | 수 MB 다운로드, iOS 멈춤 이력 | 적음 | 텍스트 → 파서 | 제외 |
| c) Claude 비전 BYOK | 장당 약 2원(Haiku) | 사용자 본인 | 모델 다국어 | 네트워크 필요 | 가장 적음 | **구조화 JSON** | **선택 채택** |
| d) Cloud Vision 등 | 월 1,000건 무료 후 유료 | 사용자 본인 | 지원 | 네트워크 필요 | 적음 | 텍스트 → 파서 | 제외 |

### 공통 흐름 (모든 방식 동일)
```
입력: [이미지 1~10장] 또는 [붙여넣은 텍스트]
  → 추출: (a) 규칙 파서 / (c) Claude 구조화 출력
  → 정규화: { date, type, amount(정수 원), memo(가맹점), kind, flags[] }
  → 후보 목록(검토 화면)
       · 행마다 체크박스(저장 여부), 날짜·금액·구분 수정
       · 카테고리 칩: 가맹점 규칙(학습) > AI 추천 > 기본 "기타"
       · 남편/아내/공동: 기본 = 이 기기 사용자, 상단 "모두 공동으로" 1탭
       · 라벨: 중복 의심 / 취소 / 이체 의심 / 확인 필요(인식 불확실) → 이 라벨이 붙으면 기본 체크 해제
  → [n건 저장] 일괄 저장 (source:"paste", importKey 기록) → 카테고리 바꾼 가맹점은 규칙으로 학습
```
- **중복 의심 기준**: 기존 거래(삭제 제외) 또는 같은 묶음 안에 **같은 금액 + 날짜 차이 ≤ 1일 + 가맹점명(공백·괄호·㈜ 제거 후) 포함 관계**인 건이 있거나, `importKey` 가 같으면 중복 의심이다. 같은 캡쳐를 두 번 올려도 두 번째에는 전부 중복 의심이 붙는다.
- **연도 추정**: 캡쳐에 연도가 없으면 올해로 본다. 그 날짜가 오늘보다 미래(+1일 초과)이면 작년으로 본다.
- **원화만**: `$`, `USD`, `해외` 등 외화 금액은 "확인 필요" 라벨을 붙이고 금액칸을 비운다(사용자가 원화를 입력해야 저장 가능, 가정 A2).

### 유형별 처리 기준
| 유형 | 후보 수 | 금액 | 날짜 | 가맹점/메모 | 구분(type) | 제외·라벨 |
|---|---|---|---|---|---|---|
| **토스 거래내역 캡쳐**(여러 건) | 행 1개 = 1건 | 행의 금액(`-`/출금 → 지출, `+`/입금 → 수입 후보). **잔액 숫자는 무시** | 위쪽 날짜 헤더(예: `12월 20일`)를 아래 행들에 적용 | 행 제목(가맹점·받는 사람) | 지출/수입. 적금·투자 계좌로 보낸 이체는 **저축** 후보 | ① 본인/부부 간 이체(`내 계좌`, 배우자 이름, `토스뱅크↔` 등) → **이체 의심**, 기본 제외(가정 A3) ② **카드대금 출금**(`○○카드` 결제·대금) → 기본 제외(카드 승인 건과 이중 집계 방지) ③ 화면 위·아래에서 잘린 행 → 제외 |
| **영수증 사진**(1건) | **항상 1건** | `합계`·`총액`·`결제금액`·`받을금액` 순으로 찾는다. 부가세·공급가액·과세물품·받은금액·거스름돈은 쓰지 않는다 | 영수증 거래일시 | 상호(맨 위 가게 이름) | 지출 | 품목별로 나누지 않는다(합계만). 금액이 여러 개라 애매하면 **확인 필요** |
| **카드 승인 문자 캡쳐**(여러 건) | 문자 1개 = 1건 | 승인 금액. `누적`·`잔여한도`·`포인트`는 무시 | 문자 안의 `MM/DD HH:mm` | 문자 끝 가맹점명 | 지출 | `취소` 문자 → **취소** 라벨, 기본 제외. 같은 금액·가맹점 원거래가 있으면 "원거래 삭제" 버튼 제공. 할부 `(3개월)` 은 **승인일에 전액**(가정) |

### 단계별 도입 (로드맵 변경)
- **Sprint 3** = 캡쳐·붙여넣기 자동 등록: (a) 파서 + 검토 화면 + 가맹점 규칙 + (c) Claude BYOK. 반복 거래(B-013)는 Sprint 4 로 옮긴다.
- 이후: 파서가 실패한 텍스트를 AI 로 다시 해석(Could), 단축어 inbox(Sprint 4) 결과도 같은 검토 화면을 쓴다.

---

## 무료 자동 인식 (Sprint 3.5)

- 작성: 기획(planner) · 2026-12-21 · 긴급 리서치 스파이크
- 배경: 사용자 요청 — "이미지에서 내가 복사하는 것 말고, **자동으로 인식**하는 기능으로 바꿔 줘." 방식 우선순위(사용자 지시): **① 무료 AI → ② 오픈소스(브라우저 안에서 실행) → ③ 무료 OCR.**
- 제약: 서버 없음(GitHub Pages), 빌드·npm 없음, 아이폰 Safari PWA 가 주 환경, 한국어 필수, 금융 캡쳐라 개인정보가 중요하다.
- 조사 기준일: 2026-12-21. 무료 한도는 자주 바뀌고, 공식 표에 없는 값이 많다. **공식 문서로 확인한 값과 제3자 관측값을 구분**해서 적었다. 실제 호출로 확인해야 하는 것은 ⚠️ 로 표시했다(사용자 전역 규칙: 새 API 는 먼저 실제로 호출해 확인).

### 결론 먼저
1. **1순위 = Groq 무료 플랜 + `qwen/qwen3.8-27b`(비전) — 사용자 본인 무료 키(BYOK).** 이미지를 넣을 수 있고, 엄격한 JSON 스키마 출력(`strict: true`)을 지원한다. 기본 설정에서 입력을 저장하지 않는다. 무료 플랜은 카드 등록이 없어서 **키가 새어도 요금이 나가지 않는다**. 지금 있는 Claude 흐름(구조화 출력 → 앱 재검증 → 후보 검토)을 그대로 쓴다. **단, 브라우저 직접 호출(CORS)이 되는지 아직 확인하지 못했다 ⚠️ → 메인 세션이 먼저 검증한다.**
2. **폴백 = 기기 안 OCR: PaddleOCR PP-OCRv5 한국어 모델(onnxruntime-web, WASM).** 사진이 기기 밖으로 나가지 않고, 키·네트워크(첫 다운로드 뒤)가 필요 없다. 결과 텍스트는 기존 `src/import/parser.js`(`parsePaste`)로 넘긴다. 빌드 없이 붙이기가 까다롭고 아이폰 WASM 메모리 버그 위험이 있어서 **스프린트 첫 단계에 통과 기준이 있는 스파이크(반나절)** 를 두고, 실패하면 **Tesseract.js 7.0.0(kor)** 으로 바꾼다.
3. **Gemini 무료 티어는 제외를 제안한다.** 기술 조건(비전, JSON 스키마, 한국 사용 가능, 무료 한도)은 가장 좋다. 하지만 약관이 "무료 서비스에 **민감·기밀·개인 정보를 제출하지 마라**"고 하고, 무료 입력은 **제품 개선(학습)에 쓰이며 사람이 읽을 수 있다**. 금융 캡쳐는 이 조건과 정면으로 충돌한다.
4. **브라우저 내장 기능은 쓸 수 없다.** Chrome Prompt API 는 데스크톱 Chrome 전용이고 한국어를 지원하지 않는다. TextDetector 는 Safari 에서 기능 플래그 뒤에 있다. iOS 라이브 텍스트는 웹 API 가 없다.
5. **Transformers.js 소형 VLM(GLM-OCR 등)은 아이폰에서 불가.** 650MB 수준 모델에 GPU 메모리 약 2GB 가 필요해서 Safari 가 탭을 종료한다.

### ① 무료 AI API (브라우저에서 사용자 키로 직접 호출)

| 후보 | 무료 한도 | 비전 | 구조화 출력 | 브라우저 CORS | 학습 · 사람 검토 | 한국 | 키 발급 | 판단 |
|---|---|---|---|---|---|---|---|---|
| **Groq 무료 플랜** `qwen/qwen3.8-27b`(Preview) | 제3자 관측 **30 RPM · 1,000 RPD · 8K TPM · 200K TPD**. 공식 표(Developer 기본값)는 10 RPM · 100 RPD · 8K TPM · 200K TPD 로 나와 서로 다름 ⚠️ | O. 요청당 최대 3장, 장당 **2,048 토큰 고정**, 요청 최대 20MB | **JSON Schema `strict: true` 지원**(공식 목록) | ⚠️ 미확인. SDK 는 `dangerouslyAllowBrowser` 옵션이 있으나, 제3자 글은 브라우저 출처 허용 안 한다고 주장 | **기본 보존 안 함.** 장애·남용 조사 때만 최대 30일 로그(옵트아웃 가능), 누구나 ZDR 켤 수 있음. 학습 금지는 DPA 의 제3자 요약만 확인 ⚠️ | ⚠️ 가입으로 확인 | console.groq.com, 카드 불필요(무료 플랜) | **1순위** |
| **Gemini 무료 티어** `gemini-3.5-flash-lite` / `3.1-flash-lite` | 공식 표에 없음. 제3자 관측(2026-10-21) **Flash-Lite 15 RPM · 500 RPD**, Flash 5 RPM · 20 RPD | O. 384px 이하는 258 토큰, 크면 768px 타일당 258 토큰. 요청 최대 20MB. HEIC 도 받음 | O(JSON 스키마, `enum`·`required`·`additionalProperties`) | ⚠️ 미확인(Google 은 "운영 환경에서 키를 클라이언트에 두지 말라"고 함) | **무료 = 제품 개선에 사용 + 사람 검토 가능.** 약관: "Do not submit sensitive, confidential, or personal information to the Unpaid Services." | O(지원 지역 목록에 South Korea) | AI Studio. 2026-05-28 부터 새 키는 auth key, 제한 없는 standard key 는 거절됨. 만 18세 이상 | **제외 제안**(약관 충돌) |
| Mistral 무료(Free/Experiment) | 공식 수치 확인 못 함 ⚠️ | 비전 모델 있음 | JSON 모드 | ⚠️ 미확인 | **무료 모드는 입력·출력을 학습에 쓸 수 있음**(옵트아웃 가능). 제3자 글은 전화번호 인증·학습 동의가 가입 조건이라고 함 | — | 전화번호 인증 | 보류 |
| OpenRouter `:free` 모델 | 20 RPM · **50 RPD**(크레딧 $10 이상 구매 이력 시 1,000) | 무료 비전 모델이 수시로 바뀜 | 모델마다 다름 | ⚠️ | **제공자마다 다름.** 무료 모델용 학습 허용 설정이 따로 있음 | — | 이메일 | 제외(모델·정책 변동, 한도 적음) |
| GitHub Models | — | — | — | — | — | — | — | **불가: 2026-07-30 은퇴** |
| Cloudflare Workers AI | 일 무료 할당 있음 | O | O | 계정 API 는 Worker(서버 코드)를 거쳐야 함 | — | — | 계정 토큰 | 제외("서버 없음" 위반) |
| (참고) Claude BYOK — Sprint 3 구현 | 유료(Haiku 5.5 캡쳐 1장 약 2원) | O | O | O(헤더 필요) | API 입력은 기본적으로 학습 안 함(Sprint 3 조사) | O | Console | 유료 선택지로 유지 |

**Groq 상세(공식 문서)**
- 엔드포인트: `POST https://api.groq.com/openai/v1/chat/completions`(OpenAI 호환). 헤더 `Authorization: Bearer <키>`, `content-type: application/json`.
- 이미지: user 메시지 content 에 `{ "type": "image_url", "image_url": { "url": "data:image/jpeg;base64,..." } }`. 장당 2,048 입력 토큰으로 계산된다. 이미지 URL 요청은 최대 20MB(초과 시 400). base64 별도 한도는 문서에 없다 ⚠️. ([Groq Vision](https://console.groq.com/docs/vision))
- 모델 `qwen/qwen3.8-27b`: 텍스트+이미지 입력, 컨텍스트 131,072, 최대 출력 16,384, **Preview**. `reasoning_effort`(`none` = 생각 없이 답, `low`/`medium`/`high`), `reasoning_format`(`hidden` 이면 최종 답만). 유료 단가 입력 $0.80 / 출력 $4.00(100만 토큰당 추정, 단위 표기 불명확 ⚠️). ([Qwen3.8 27B 모델 페이지](https://console.groq.com/docs/model/qwen/qwen3.8-27b))
- 구조화 출력: `response_format: { type: "json_schema", json_schema: { name, strict: true, schema } }`. strict 지원 모델 목록에 `qwen/qwen3.8-27b` 가 있다. ([Structured Outputs](https://console.groq.com/docs/structured-outputs))
- 데이터: "By default, Groq does not retain customer data for inference requests." 장애·남용 조사 때 최대 30일 로그, Data Controls 에서 옵트아웃·ZDR. ([Your Data](https://console.groq.com/docs/your-data)) 학습 금지 조항은 Services Agreement/DPA 를 직접 읽어 확인해야 한다 ⚠️([Services Agreement](https://console.groq.com/docs/legal/services-agreement), [DPA](https://console.groq.com/docs/legal/customer-data-processing-addendum)).
- 한도: 조직(계정) 단위로 걸린다(키 단위 아님). 정확한 값은 콘솔 Limits 화면이 기준. ([Rate Limits](https://console.groq.com/docs/rate-limits), 제3자 관측: [benchlm — Groq free tier](https://benchlm.ai/free-tier/groq), [activepieces — Groq free tier](https://www.activepieces.com/blog/groq-free-tier-daily-request-limits-2026-guide))
- 실사용 계산: 캡쳐 1장 ≈ 이미지 2,048 + 지시문·카테고리 약 1,000 + 출력 약 1,500 = **약 4,500 토큰**. 8K TPM 이면 **분당 1~2장**, 200K TPD 면 **하루 약 40장**이다. 부부가 하루 몇 장 쓰는 데에는 충분하지만 **여러 장을 연달아 올리면 429 가 날 수 있다** → 순차 처리 + 429 때 `retry-after` 만큼 기다렸다 재시도(최대 1회) + 그래도 안 되면 기기 안 OCR 로 넘기기.
- 한국어 정확도: Qwen3-VL 계열은 OCR 을 32개 언어로 넓혔다고 발표했으나, 한국어를 콕 집은 공식 수치는 못 찾았다 ⚠️ ([Qwen3-VL GitHub](https://github.com/qwenlm/qwen3-vl)). → 스프린트에서 가상 샘플 3장으로 잰다.
- 이미지 해상도: 장당 토큰이 2,048 로 고정이라 **서버에서 줄여서 볼 가능성**이 있다. 세로로 긴 토스 캡쳐(1179×2556)의 작은 글씨가 뭉개지는지 ⚠️ 확인하고, 뭉개지면 **세로로 2조각으로 잘라 보내기**(같은 요청 2장, 최대 3장 제한 안)를 쓴다.
- 위험: Preview 모델이라 예고 후 내려갈 수 있다(같은 회사가 `llama-4-scout` 를 2026-07-17 에 내렸다 — [Groq changelog](https://console.groq.com/docs/changelog)). → 모델 ID 를 코드 상수 1곳에 두고, 설정에서 바꿀 수 있게 하고, `GET /openai/v1/models` 로 비전 모델이 있는지 연결 테스트에서 확인한다.

**Gemini 상세(공식 문서)**
- 무료 모델 목록(가격 페이지): `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`, `gemini-2.5-flash-lite`, `gemini-3-flash-preview`, `gemini-3.8-flash`, `gemini-3.6-flash` 등. **무료 티어는 모든 모델이 "Used to improve our products: Yes".** ([Gemini pricing](https://aistudio.google.com/docs/pricing))
- 무료 한도: 공식 표는 일부 특수 모델만 숫자를 싣고 나머지는 AI Studio 화면에서 보라고 한다. Flash-Lite 15 RPM · 500 RPD 는 제3자 관측값이다. ([Rate limits](https://aistudio.google.com/docs/rate-limits), [imisofts — 2026-10-21 관측](https://imisofts.com/blog/gemini-api-free-tier-limits/), [aifreeapi — per tier](https://www.aifreeapi.com/en/posts/gemini-api-rate-limits-per-tier), [limitdex — 2026-12-07](https://limitdex.com/gemini-api-usage-limits))
- 약관(Unpaid Services, 2026-03-23 시행): 입력과 응답을 서비스 제공·개선에 사용, "human reviewers may read, annotate, and process your API input and output", **"Do not submit sensitive, confidential, or personal information to the Unpaid Services."**, 만 18세 이상. ([Gemini API Additional Terms](https://aistudio.google.com/docs/terms))
- 한국: 지원 지역 목록에 포함. ([Available regions](https://aistudio.google.com/docs/available-regions))
- 엔드포인트: 새 기본은 `POST https://generativelanguage.googleapis.com/v1beta/interactions`(헤더 `x-goog-api-key`, `Api-Revision: 2026-05-20`, 이미지 `{type:"image", data, mime_type}`, 구조화 `response_format.schema`). 기존 `.../v1beta/models/{model}:generateContent` 도 "legacy 지만 완전 지원". ([Image understanding](https://aistudio.google.com/docs/image-understanding), [Structured output](https://aistudio.google.com/docs/structured-output), [Interactions API](https://ai.google.dev/gemini-api/docs/interactions))
- 키: 2026-05-28 이후 새 키는 서비스 계정에 묶인 auth key, 제한 없는 standard key 는 거절된다. 공식 권고는 "Never expose keys client-side in production". ([Using Gemini API keys](https://aistudio.google.com/docs/api-key?generate-content=true))
- 판단: **기술적으로는 최상이지만 약관상 금융 캡쳐를 보내면 안 된다.** 마스킹해도 이름·가맹점·금액·시각이 남아 개인정보다. 결제 계정을 연결한 유료 티어는 학습에 쓰지 않지만 "무료"가 아니다. → 제외 제안, 사용자가 위험을 알고도 원하면 Could(B-037)로만 둔다.

**기타**
- Mistral: 무료 모드 학습 기본 사용·옵트아웃 가능([Mistral 도움말 — 학습 사용](https://help.mistral.ai/en/articles/323757-do-you-use-my-user-data-to-train-your-artificial-intelligence-models), [옵트아웃 방법](https://help.mistral.ai/en/articles/455207-can-i-opt-out-of-my-input-or-output-data-being-used-for-training)). 무료 한도·CORS 를 공식으로 확인하지 못해 보류.
- OpenRouter: [Limits](https://openrouter.ai/docs/limits), [Provider logging — 무료/유료 학습 설정 분리](https://openrouter.ai/docs/guides/privacy/provider-logging).
- GitHub Models: "fully retired on July 30, 2026". ([GitHub Docs](https://docs.github.com/en/github-models/use-github-models/prototyping-with-ai-models))

### ② 브라우저 안 오픈소스

| 후보 | 라이선스 | 한국어 근거 | 첫 로딩 | 아이폰 1장(추정) | 자체 호스팅 | 빌드 없이 | 판단 |
|---|---|---|---|---|---|---|---|
| **PaddleOCR PP-OCRv5** (`PP-OCRv5_mobile_det` + `korean_PP-OCRv5_mobile_rec`) + `@paddleocr/paddleocr-js` 0.4.2 + onnxruntime-web | Apache-2.0(모델·SDK), ORT MIT | **공식 88.0%**(한국어 5,007장 데이터셋, 이전 세대 대비 +65.0%p). 사용기: 음절은 모두 맞고 띄어쓰기가 일부 빠짐 | 전송 기준 **약 19MB** 보고(한국어). 파일 합계는 워커 번들 11.3MB + ORT wasm + det + kor rec 7.9MB(tar) 등 **약 30~45MB 추정** | **5~15초 추정**(근거: M1 Pro 멀티스레드 3.7초/쪽, 데스크톱 단일 스레드 한국어 9초(다운로드 포함). 아이폰은 COOP/COEP 를 못 켜서 단일 스레드) ⚠️ | O. 모든 파일 100MB 미만. 저장소 +수십 MB(1GB 권장 한도 안) | **까다로움**: SDK 가 `js-yaml`·`clipper-lib`·`@techstark/opencv-js`·`onnxruntime-web` 를 bare import → **import map** 필요(Safari 16.4+ 지원). 한국어는 내장 `lang` 이 아니라 **모델 이름·URL 직접 지정** | **폴백 1순위(스파이크 게이트)** |
| Tesseract.js 7.0.0 + `kor` | Apache-2.0 | 공개 벤치마크 없음 ⚠️. 디지털 캡쳐(깨끗한 글자)는 나은 편, 사진 영수증은 약할 것으로 예상 | `kor` best_int 1.57MB(일반 6.95MB) + WASM 코어 수 MB → **약 5~8MB** | 5~20초 추정 ⚠️. iOS 17 에서 멈춤 이력(2023, 이후 버전에서 우회) | O | **쉬움**(UMD 스크립트 + 워커, 경로 3개 지정) | 폴백의 폴백 |
| Transformers.js + GLM-OCR(0.9B) 등 VLM | MIT 등 | — | 약 650MB | **불가**: GPU 메모리 약 2GB 필요, 아이폰 Safari 가 탭 종료. SafeOCR 도 아이폰에선 PP-OCRv5 WASM 으로 대체 | 파일 크기상 사실상 불가 | 어려움 | 제외 |
| Transformers.js + Florence-2 | MIT | OCR 이 영어 중심, 한국어 근거 없음 ⚠️ | 수백 MB | 무거움 | — | — | 제외 |

**PaddleOCR 상세와 위험**
- 공식 브라우저 SDK: `@paddleocr/paddleocr-js` 최신 0.4.2, Apache-2.0, `exports` 는 ESM(`dist/index.mjs` 81KB) + 워커 번들(`dist/assets/worker-entry-*.js` 11.3MB, `new URL(..., import.meta.url)` 로 생성). 기본 모델은 Baidu BOS(`https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0/<모델>_onnx_infer.tar`) 에서 받고, ORT wasm 은 jsDelivr 에서 받는다 → **둘 다 자체 호스팅으로 바꿔야 한다**(CSP·개인정보·가용성). 내장 언어는 `ch`/`chinese_cht`/`en`/`japan` 뿐이고 `korean` 을 `lang` 으로 주면 오류다 → `textRecognitionModelName: "korean_PP-OCRv5_mobile_rec"` + 모델 URL 직접 지정(사용기에서 동작 확인). ([npm 파일 목록](https://data.jsdelivr.com/v1/packages/npm/@paddleocr/paddleocr-js@0.4.2?structure=flat), [package.json](https://cdn.jsdelivr.net/npm/@paddleocr/paddleocr-js@0.4.2/package.json), [PaddleOCR 브라우저 배포 문서](https://www.paddleocr.ai/main/en/version3.x/inference_deployment/cross_platform/browser.html), [dev.to — Web Worker 에서 PaddleOCR 한국어 실행기](https://dev.to/tofutoon/running-paddleocr-in-a-web-worker-four-tests-and-a-reading-order-bug-1h0c))
- 한국어 정확도: [PP-OCRv5 다국어 모델 표](https://www.paddleocr.ai/main/en/version3.x/algorithm/PP-OCRv5/PP-OCRv5_multi_languages.html) — `korean_PP-OCRv5_mobile_rec` 88.0. ONNX 변환본(Apache-2.0, kor rec 13MB onnx): [monkt/paddleocr-onnx](https://huggingface.co/monkt/paddleocr-onnx). v5 det 는 v5 rec 와만 짝을 맞춘다.
- 아이폰 동작 근거: [SafeOCR](https://github.com/ysjprojects/safeocr) 가 아이폰·아이패드에서 PP-OCRv5 WASM(약 21MB 번들)을 기본 엔진으로 쓴다. 스레드 헤더(COOP/COEP)가 없어도 단일 스레드로 동작한다고 적었다.
- **위험 1 — iOS 26 WASM 메모리 버그**: [WebKit 304810](https://bugs.webkit.org/show_bug.cgi?id=304810) — Safari 26.x 에서 WASM 컴파일 스레드 메모리가 계속 늘어 탭이 강제 종료된다. 주로 Emscripten ASYNCIFY 빌드에서 재현되고, onnxruntime 이슈와 연관이 거론됐다(2026-09 에도 재현). ORT 의 WebGPU(JSEP) 빌드가 ASYNCIFY 를 쓰므로 **WASM 전용(비 JSEP) 빌드 + `numThreads: 1`** 을 쓰고, 3장 연속 처리로 종료되지 않는지 실기기에서 본다 ⚠️. 아이폰 WebContent 프로세스 한도는 약 2GB 로 관측됐다([Apple 포럼](https://developer.apple.com/forums/thread/823061)).
- **위험 2 — CSP**: WASM 컴파일에는 `script-src 'wasm-unsafe-eval'` 이 필요하다(Sprint 2 CSP 확장). 모듈 워커는 `worker-src 'self'`.
- **위험 3 — 빌드 없음**: import map 으로 bare import 를 `vendor/ocr/` 파일에 연결해야 한다. opencv-js 가 메인 스레드에도 static import 되면 10MB 가량이 두 번 받아질 수 있다 → 스파이크에서 확인.
- **위험 4 — 줄 순서**: OCR 은 글자 상자(좌표)를 돌려준다. 토스 목록은 "가맹점(왼쪽) · 금액(오른쪽)"이 같은 높이에 있으므로 **세로로 겹치는 상자를 한 줄로 묶어 왼쪽→오른쪽으로 이어 붙인 뒤** `parsePaste` 로 넘긴다. 사용기에서 숫자 앞 띄어쓰기가 빠지는 현상(`표는12,000원`)이 있었으므로 파서가 이 형태도 받아야 한다.

### ③ 브라우저 내장
| 기능 | 상태 | 판단 |
|---|---|---|
| Chrome 내장 AI(Prompt API, Gemini Nano, 이미지 입력·`responseConstraint` 스키마) | Chrome 148 웹 출시. **Windows/macOS/Linux/Chromebook Plus 만**, Android·iOS 미지원. 입력 언어 en/ja/es/de/fr — **한국어 없음**. 저장공간 22GB·GPU 4GB 이상 요구 ([Prompt API](https://developer.chrome.com/docs/ai/prompt-api), [Chrome at I/O 2026](https://developer.chrome.com/blog/chrome-at-io26)) | 제외(아이폰 불가, 한국어 불가) |
| Shape Detection `TextDetector` | Chrome 은 플래그 뒤([Shape Detection](https://developer.chrome.com/docs/capabilities/shape-detection)). Safari 는 설정 > Safari > 고급 > 기능 플래그 "Shape Detection API" 로만 켜지고 iOS 18 이후 동작이 끊겼다는 보고([WebKit 281848](https://bugs.webkit.org/show_bug.cgi?id=281848), [WebKit 198174](https://bugs.webkit.org/show_bug.cgi?id=198174)) | 제외 |
| iOS 라이브 텍스트 | 기기 기능, 웹에서 호출할 API 없음 | 지금의 수동 경로로만 유지 |

### 추천 설계 (기존 코드 재사용)
```
사진(카메라/앨범) → image.js prepareImage (긴 변 1568px, JPEG 0.85, EXIF 제거)
  ├─ [1순위] Groq 키 있음 + 온라인 + 동의됨
  │     → groq.js: OpenAI 호환 요청(image_url data URL + 지시문)
  │       response_format = json_schema(strict) ← claude.js buildSchema/buildPrompt 그대로
  │     → finish_reason === "stop" 일 때만 파싱 → claude.js toCandidates 로 재검증
  │     → (429/네트워크/CORS/5xx) → "기기 안에서 인식할까요?" 1탭 → 폴백
  ├─ [유료 선택] Claude 키 → 기존 claude.js (변경 없음)
  └─ [폴백] 기기 안 OCR (ocr-local.js, 워커)
        → 글자 상자 → 줄 재구성(순수 함수) → 텍스트
        → parser.js parsePaste(text, { today, memberNames }) → 후보[]
  ↓ 공통
review.js buildReviewRows (중복·라벨·카테고리 추천) → 검토 화면 → 일괄 저장 (source:"paste")
```
- `buildSchema`·`buildPrompt`·`toCandidates`·`LABELS`·`KINDS` 는 claude.js 에서 공용 모듈로 옮기거나 그대로 import 한다(동작 변경 없이). 제공자별 차이는 **요청 본문, 헤더, 응답 꺼내기, 오류 코드 매핑** 4개뿐이다.
- 자동 인식 결과는 지금처럼 **바로 저장하지 않고** 검토 화면을 거친다.

### 개인정보 위험 정리 (사용자에게 그대로 보여 줄 내용)
| 방식 | 사진이 어디로 가나 | 저장·학습 | 키 유출 시 |
|---|---|---|---|
| Groq 무료(1순위) | Groq(미국) 서버로 전송 | 기본 저장 안 함. 장애·남용 조사 때 최대 30일 로그 가능 → **Data Controls 에서 ZDR 켜기 권장**. 학습 금지는 약관 원문 확인 필요 ⚠️ | 카드 없는 무료 플랜이라 **요금 0**, 다른 사람이 무료 한도를 써 버릴 수는 있음 → 콘솔에서 키 삭제 |
| Gemini 무료(제외 제안) | Google 서버로 전송 | **학습에 사용 + 사람이 읽을 수 있음. 약관이 개인정보 제출 금지** | 무료라 요금 0 |
| Claude(유료 선택) | Anthropic 서버로 전송 | API 입력은 기본 학습 안 함 | **요금 청구** 가능 → 월 한도 설정 |
| 기기 안 OCR(폴백) | **기기 밖으로 안 나감** | 없음 | 키 없음 |
- 공통 완화: 처음 켤 때 동의 화면, 계좌·카드번호가 보이면 가리고 올리라는 안내, 키는 기기 localStorage 에만(백업·동기화·로그·URL 에 없음), CSP `connect-src` 에 실제 쓰는 도메인 1개씩만 추가.

### 메인 세션 실측 결과 (2026-12-21, 기록란)
- (메인 세션이 아래 sprint-3_5 "0. 사전 검증" 목록을 실제로 호출한 뒤 여기에 결과를 적는다. 키 값은 적지 않는다.)

---

## 사용자 확인 필요
0. **이미지 자동 등록 방식** — 기본은 "라이브 텍스트 복사 → 붙여넣기"(무료, 키 없음)이고, 원하면 Claude API 키(본인 결제, 캡쳐 1장 약 2원)를 넣어 "사진 바로 올리기"를 켜는 구성입니다. 괜찮을까요? *기본값: 둘 다 만들고, AI 는 키를 넣은 기기에서만 켜짐*
1. **주로 쓰는 카드/은행**은 어디인가요? (예: 공동생활비 = ○○카드, 남편 = ○○, 아내 = ○○) — 파서·프리셋 우선순위를 정합니다. *기본값: 신한·삼성·KB국민·현대 + 카카오뱅크·토스뱅크 순으로 지원*
2. **뱅크샐러드(또는 토스) 가계부를 이미 쓰고 계신가요?** 쓰신다면 엑셀 업로드를 Sprint 3으로 앞당깁니다. *기본값: 안 씀 → Sprint 5*
3. **카드 승인 SMS를 유료(카드당 월 200~300원)로 받을 의향**이 있나요? 단축어 완전 자동화는 SMS로 오는 카드에만 됩니다. *기본값: 주로 쓰는 공동카드 1장만 SMS 신청*
4. **단축어에 GitHub 토큰을 넣는 것**(폰 안에만 저장, 단축어 공유 금지)에 동의하시나요? *기본값: 동의 → c1 inbox 방식*
5. **(Sprint 3.5) Groq 무료 키 발급과 전송 동의** — console.groq.com 에서 무료 키(카드 불필요)를 만들어 주실 수 있나요? 캡쳐가 Groq(미국) 서버로 가고, 기본 설정에서는 저장되지 않습니다(Data Controls 에서 ZDR 켜기 권장). *기본값: 발급 + ZDR 켜기. 키가 없으면 기기 안 인식만 켜짐*
6. **(Sprint 3.5) Gemini 무료 티어 제외** — 한도와 기능은 가장 좋지만, 약관이 무료 서비스에 개인정보를 보내지 말라고 하고 사람이 입력을 읽을 수 있습니다. 제외해도 될까요? *기본값: 제외*
7. **(Sprint 3.5) 기기 안 인식 첫 다운로드** — 처음 한 번 약 20~45MB 를 받습니다(이후 캐시). 괜찮을까요? *기본값: 괜찮음, Wi-Fi 가 아니면 한 번 더 확인*

### 메인 세션 실측 결과 (2026-12-21, curl, 키 없이)
| 항목 | 결과 |
|---|---|
| Groq `OPTIONS /openai/v1/chat/completions` (Origin github.io) | **204**, `access-control-allow-origin: *`, `allow-headers: authorization,content-type`, POST 허용 → 브라우저 직접 호출 가능 |
| Groq 키 없이 POST | 401 `invalid_api_key`, 401에도 ACAO `*` 붙음 → 오류 메시지 읽기 가능 |
| Groq expose-headers | 응답에 `access-control-expose-headers` 없음 → **브라우저에서 `x-ratelimit-*`, `retry-after` 헤더 못 읽음**. 429는 상태코드만으로 처리할 것 |
| Groq 모델 목록·실제 비전 호출 | 키 없어서 미확인 (키 수령 후) |
| Gemini preflight | 200, ACAO=origin (가능하지만 약관상 제외) |
| Mistral preflight | 200, ACAO `*` (학습 기본 사용으로 제외) |
| PaddleOCR det tar | 200, 4.84MB |
| PaddleOCR korean rec tar | 200, 13.5MB |
| paddleocr-js 0.4.2 / tesseract.js 7.0.0 (jsDelivr) | 200 |
