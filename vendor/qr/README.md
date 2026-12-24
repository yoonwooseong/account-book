# vendor/qr — QR 만들기·읽기 (Sprint 5, B-043)

둘째 폰 연결 QR 을 **기기 안에서** 그리고 읽기 위한 오픈소스 파일이다. npm 배포본의 파일을 수정 없이(이름만 바꿔) 자체 호스팅한다.
앱 첫 화면·서비스 워커 precache 에는 들어가지 않는다. "다른 폰 연결하기" 또는 "QR 로 연결"을 처음 쓸 때 `src/qr/codec.js` 가 부르고, 서비스 워커가 `ab-qr-v1` 캐시에 보관한다(합계 308,792 바이트 ≈ 0.3MB, 앱 버전이 올라가도 유지).
개인 데이터·키는 없다. 받은 날짜: 2026-12-25.

| 파일 | 크기(바이트) | SHA-256 | 출처 | 버전 | 라이선스 |
|---|---|---|---|---|---|
| `jsQR-1.4.0.js` | 256,885 | `bc40c8a15196236b2314db0856f72ca0b49980cd5413b8c852a7349f5fee0859` | npm `jsqr@1.4.0` 의 `dist/jsQR.js` | 1.4.0 | Apache-2.0 |
| `qrcode-generator-2.0.4.mjs` | 51,907 | `ea91d7118a5395289170da848b7c6758b996163bfbccf312591ab65a4911b7c0` | npm `qrcode-generator@2.0.4` 의 `dist/qrcode.mjs` | 2.0.4 | MIT |
| `LICENSE-jsqr.txt` | 11,358 | `c6596eb7be8581c18be736c846fb9173b69eccf6ef94c5135893ec56bd92ba08` | npm `jsqr@1.4.0` 의 `LICENSE` | — | Apache-2.0 원문 |
| `LICENSE-qrcode-generator.txt` | — | — | 아래 고지 참고 | — | MIT |

npm 패키지(tgz)의 sha512(npm 에 게시된 값과 일치 확인):
- jsqr 1.4.0: `sha512-dxLob7q65Xg2DvstYkRpkYtmKm2sPJ9oFhrhmudT1dZvNFFTlroai3AWSpLey/w5vMcLBXRgOJsbXpdN9HzU/A==`
- qrcode-generator 2.0.4: `sha512-mZSiP6RnbHl4xL2Ap5HfkjLnmxfKcPWpWe/c+5XxCuetEenqmNFf1FH/ftXPCtFG5/TDobjsjz6sSNL0Sr8Z9g==`

## 고지
- jsQR: Apache License 2.0 (`LICENSE-jsqr.txt`).
- QR Code Generator for JavaScript: Copyright (c) 2009 Kazuhiko Arase. MIT License. 배포본에 LICENSE 파일이 없어 파일 머리말(저작권자, MIT 표기)과 `package.json`(`"license": "MIT"`)을 근거로 `LICENSE-qrcode-generator.txt` 를 작성했다.
- 'QR Code' 는 DENSO WAVE INCORPORATED 의 등록 상표다.

## 오류 정정 수준 (측정 2026-12-25)
가짜 토큰(`github_pat_` + 82자)과 코드 16자를 넣은 161바이트, 375px 화면(여백 뺀 폭 343px, 3배율) 기준. 판독은 **합성 사진** 24종 × 2장(4032×3024 급, 회전·원근·흐림·노이즈·무아레·반사광·작은 크기)을 맥 크롬에서 앱 코드로 읽은 결과이며, 실제 아이폰 카메라 사진이 아니다.

| 수준 | 버전 | 한 칸 | 합성 사진 판독 |
|---|---|---|---|
| **L (채택)** | 8 (49칸) | 6.0px | 48/48 |
| M | 9 (53칸) | 5.3px | 45/48 |
| Q | 11 (61칸) | 4.7px | 44/48 |
| H | 13 (69칸) | 4.3px | 재지 않음 |

화면에 띄운 QR 은 찢기거나 가려지지 않으므로 복원력보다 큰 칸이 유리했다.

## 갱신 절차
1. 새 버전을 받아 npm 의 sha512 와 비교하고 크기·SHA-256 을 이 표에 적는다. 파일 이름에 버전을 넣는다.
2. `src/qr/codec.js` 의 경로를 고치고 `sw.js` 의 `QR_CACHE` 이름을 올린다(예: `ab-qr-v2`) → 옛 캐시는 activate 때 지워진다.
