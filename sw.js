// 서비스 워커: 앱 셸 캐시 (오프라인 실행).
// 모든 경로는 sw.js 위치 기준 상대경로 → GitHub Pages 하위 경로(/account-book/)에서도 동작.
// 버전은 src/version.js 의 APP_VERSION 하나만 올린다. 앱이 './sw.js?v=<APP_VERSION>' 으로 등록하므로
// 여기서는 등록 URL 의 v 값으로 캐시 이름을 만든다(이 파일은 배포 때 고칠 필요 없음).
const CACHE_VERSION = new URL(self.location.href).searchParams.get('v') || 'dev';
const CACHE_NAME = `ab-shell-${CACHE_VERSION}`;
// 기기 안 OCR 자원(vendor/ocr/, 약 42MB): 앱 셸과 분리된 캐시. 첫 사용 때 앱(ocr-local.js)이 채운다.
// precache 하지 않고, APP_VERSION 이 올라가도 지우지 않는다. OCR 자원 버전이 바뀔 때만 이름을 바꾼다(ocr-local.js OCR_CACHE 와 같은 값).
const OCR_CACHE = 'ab-ocr-v1';
// QR 라이브러리(vendor/qr/, 약 0.3MB): 처음 쓸 때 여기서 받아 따로 보관한다. APP_VERSION 과 무관하고, 파일을 바꿀 때만 이름을 올린다.
const QR_CACHE = 'ab-qr-v1';

const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './styles/app.css',
  './src/app.js',
  './src/version.js',
  './src/model.js',
  './src/store.js',
  './src/github.js',
  './src/sync.js',
  './src/vault.js',
  './src/categories.js',
  './src/goal.js',
  './src/cut.js',
  './src/ui/dom.js',
  './src/ui/dashboard.js',
  './src/ui/list.js',
  './src/ui/goal.js',
  './src/ui/goalsheet.js',
  './src/ui/entry.js',
  './src/ui/settings.js',
  './src/ui/onboarding.js',
  './src/ui/syncstatus.js',
  './src/ui/syncsettings.js',
  './src/ui/vaultpanel.js',
  './src/ui/fold.js',
  './src/ui/rename.js',
  './src/ui/remember.js',
  './src/ui/qrshare.js',
  './src/ui/qrjoin.js',
  './src/qr/payload.js',
  './src/qr/codec.js',
  './src/ui/aisettings.js',
  './src/ui/importview.js',
  './src/import/normalize.js',
  './src/import/parser.js',
  './src/import/dictionary.js',
  './src/import/suggest.js',
  './src/import/rename.js',
  './src/import/review.js',
  './src/import/claude.js',
  './src/import/image.js',
  './src/import/groq.js',
  './src/import/method.js',
  './src/import/ocr-lines.js',
  './src/import/stitch.js',
  './src/import/frames.js',
  './src/import/video.js',
  './src/import/ocr-local.js',
  './src/import/ocr-worker.js',
  './src/import/ocr-quiet.js',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL.map((p) => new Request(p, { cache: 'reload' }))))
      .then(() => {
        // 업데이트는 사용자가 "새로고침"을 눌렀을 때(SKIP_WAITING) 적용 → 한 세션 안에서 셸 버전이 섞이지 않음.
        // 예외: 첫 설치, 또는 버전 쿼리 없이 등록된 옛 SW(토스트 기능 없음)를 대체할 때는 바로 활성화.
        const active = self.registration.active;
        if (!active || !new URL(active.scriptURL).searchParams.has('v')) return self.skipWaiting();
        return undefined;
      }),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys
        .filter((k) => (k.startsWith('ab-shell-') && k !== CACHE_NAME) || (k.startsWith('ab-ocr-') && k !== OCR_CACHE)
          || (k.startsWith('ab-qr-') && k !== QR_CACHE))
        .map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // 외부 요청(api.github.com 등)은 가로채거나 캐시하지 않음

  // 버전 확인용 요청(?fresh=…)은 캐시를 거치지 않고 네트워크로
  if (url.searchParams.has('fresh')) return;

  // 기기 안 OCR 자원: 별도 캐시 우선 → 없으면 네트워크(캐시에 넣는 일은 앱이 진행률과 함께 한다)
  const scope = new URL('./', self.location.href).pathname;
  if (url.pathname.startsWith(`${scope}vendor/ocr/`)) {
    event.respondWith(
      caches.open(OCR_CACHE)
        .then((c) => c.match(req, { ignoreSearch: true }))
        .then((hit) => hit || fetch(req)),
    );
    return;
  }

  // QR 라이브러리: 캐시 우선 → 없으면 받아서 넣어 둔다
  if (url.pathname.startsWith(`${scope}vendor/qr/`)) {
    event.respondWith(
      caches.open(QR_CACHE).then(async (c) => {
        const hit = await c.match(req, { ignoreSearch: true });
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) event.waitUntil(c.put(url.origin + url.pathname, res.clone()).catch(() => {}));
        return res;
      }),
    );
    return;
  }

  // 앱 페이지 이동: 캐시된 셸(index.html) 우선 → HTML·JS·CSS 가 항상 같은 버전.
  // 새 버전은 SW 업데이트(새 캐시) + 사용자의 새로고침으로만 반영된다.
  if (req.mode === 'navigate') {
    const scopePath = new URL('./', self.location.href).pathname;
    const isShell = url.pathname === scopePath || url.pathname === `${scopePath}index.html`;
    if (!isShell) return; // 앱 외 경로는 브라우저 기본 동작
    event.respondWith(
      caches.open(CACHE_NAME)
        .then((c) => c.match('./index.html', { ignoreSearch: true }).then((r) => r || c.match('./', { ignoreSearch: true })))
        .then((hit) => hit || fetch(req)),
    );
    return;
  }

  // 정적 자원: 이 버전 캐시 우선 → 없으면 네트워크
  event.respondWith(
    caches.open(CACHE_NAME)
      .then((c) => c.match(req, { ignoreSearch: true }))
      .then((hit) => hit || fetch(req)),
  );
});
