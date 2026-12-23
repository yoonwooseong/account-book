# 우리집 가계부 (신혼부부용) — 프로젝트 규칙

## 목표
신혼부부 두 사람이 아이폰과 웹에서 같은 가계부를 함께 쓰고,
**한 달 수입 · 지출 · 저축을 한눈에** 볼 수 있게 한다.

## 최우선 원칙: 편하게 쓰기 (사용자 지시)
모든 기획·개발·리뷰 판단에서 **입력 편의성이 1순위**다. 기능이 늘어도 사용 흐름은 짧아져야 한다.
- 사진/붙여넣기 → 자동 인식 → 확인 1번 → 저장. 사용자가 직접 복사·타이핑하게 만드는 단계는 최후 폴백으로만.
- 탭 수를 줄이는 기본값을 고른다 (자동 시작, 추천값 미리 선택, 마지막 선택 기억).
- 설정이 필요하면 한 번만, 안내와 함께. 리뷰어는 "탭 수/단계 수 증가"를 🟡 이상으로 지적한다.

## 기술 제약 (변경 시 사용자 승인 필요)
- **서버 없음.** 정적 사이트(GitHub Pages)로 호스팅한다.
- **빌드 도구 없음.** 순수 HTML/CSS/JS (ES Modules). npm/node 의존성 금지 (로컬에 node 없음).
- 아이폰은 **PWA**(홈 화면에 추가)로 사용. Safari 기준으로 동작 확인.
- 데이터 저장: GitHub 리포지토리의 JSON 파일을 GitHub REST API(Contents API)로 읽고 쓴다.
  - 앱 코드 리포(공개, Pages) 와 데이터 리포(비공개) 를 분리한다.
  - 인증은 Fine-grained Personal Access Token(데이터 리포 한정, Contents read/write)을 기기의 localStorage에 보관.
  - 오프라인/토큰 미설정 시에도 localStorage에 저장되고, 연결되면 동기화.
- 외부 CDN 라이브러리는 꼭 필요할 때만, 버전 고정해서 사용.
- 개인정보(토큰, 실제 금융 데이터)는 절대 앱 코드 리포에 커밋하지 않는다.

## 디렉터리
```
index.html, manifest.webmanifest, sw.js   # PWA 진입점
src/            # JS 모듈 (store, sync, ui, import 등)
styles/         # CSS
docs/           # 기획 문서, 백로그, 스프린트 기록, 리뷰 기록
.claude/agents/ # 서브에이전트 정의
```

## 애자일 운영 방식
스프린트 단위로 돌린다. 한 스프린트 = 아래 사이클 1회.

1. **기획(planner)**: `docs/backlog.md` 우선순위 정리, 이번 스프린트 범위와 수용 기준(AC) 작성 → `docs/sprints/sprint-N.md`
2. **개발(developer)**: 스프린트 문서의 AC만 구현. 범위 밖 작업 금지(필요하면 백로그에 제안으로 추가).
3. **리뷰(reviewer)**: AC 충족 여부, 버그, 보안(토큰 노출), 모바일 UX 검토 → `docs/reviews/sprint-N.md` 에 등급(🔴필수/🟡권장/🟢사소) 으로 기록
4. **수정(developer)**: 🔴 전부, 🟡 가능한 만큼 수정
5. **회고**: 스프린트 문서 하단에 잘된 점/개선점/다음 스프린트 후보 기록

## Definition of Done
- 스프린트 AC 모두 충족
- 리뷰 🔴 항목 0개
- 아이폰 Safari 폭(375px)과 데스크톱 폭 모두에서 레이아웃 깨짐 없음
- 콘솔 에러 없음
- 토큰/개인 데이터가 코드에 하드코딩되지 않음
- 배포 시 `src/version.js` 의 `APP_VERSION` 증가 (안 하면 설치된 아이폰이 옛 캐시 사용)

## 코드 규칙
- 금액은 **정수(원)** 로 저장. 부동소수 금지.
- 날짜는 `YYYY-MM-DD` 문자열, 월 단위 키는 `YYYY-MM`.
- 데이터 스키마 변경 시 `docs/data-schema.md` 를 같이 수정하고 `schemaVersion` 을 올린다.
- UI 문구는 한국어.
- 커밋 메시지: `[sprint-N] 타입: 내용` (타입: feat/fix/docs/refactor/style)
