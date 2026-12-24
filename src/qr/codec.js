// QR 그리기·사진 판독 (B-043, 브라우저 전용). 라이브러리(vendor/qr)는 처음 쓸 때만 받는다.
// 내용은 인자와 반환값으로만 오가고 출력하지 않는다. 쓰고 난 캔버스는 바로 비운다.
import { decode } from '../import/image.js';

const DRAW_LIB = '../../vendor/qr/qrcode-generator-2.0.4.mjs';
const READ_LIB = '../../vendor/qr/jsQR-1.4.0.js';
const LEVEL = 'L'; // 오류 정정 수준. 낮을수록 칸이 커서 흔들린 사진에 강했다(vendor/qr/README.md 측정)
const QUIET = 4; // QR 둘레 여백(칸)
// 판독 순서: [줄여 볼 긴 변(px), 대비 조정]. 대비를 조정하면 노이즈·무아레에 강하고 빠르다(원본은 노이즈가 많으면 크기에 따라 수십 초까지 걸림).
// 조명이 아주 고르지 않은 사진을 위해 작은 크기 원본도 본다.
const PASSES = [[1200, true], [900, true], [1600, true], [700, true], [900, false], [1200, false], [2400, true]];

let tries = 0;
/** 받다가 실패한 주소는 브라우저가 실패를 기억할 수 있어 다음에는 다른 주소로 받는다 */
async function load(path) {
  const url = new URL(path, import.meta.url);
  if (tries) url.searchParams.set('retry', String(tries));
  try {
    return await import(url.href);
  } catch (e) {
    tries += 1;
    throw e;
  }
}

export async function loadDrawer() {
  const { qrcode } = await load(DRAW_LIB);
  /** maxCss(px) 안에 들어가는 가장 큰 크기로 그린다. 칸이 기기 픽셀에 딱 맞게(흐려지지 않게) */
  return (canvas, text, maxCss) => {
    const qr = qrcode(0, LEVEL);
    qr.addData(text, 'Byte');
    qr.make();
    const n = qr.getModuleCount();
    const dpr = window.devicePixelRatio || 1;
    const cell = Math.max(1, Math.floor((maxCss * dpr) / (n + QUIET * 2)));
    const size = cell * (n + QUIET * 2);
    canvas.width = size;
    canvas.height = size;
    canvas.style.width = `${size / dpr}px`;
    canvas.style.height = `${size / dpr}px`;
    const g = canvas.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, size, size);
    g.fillStyle = '#000';
    for (let y = 0; y < n; y += 1) {
      for (let x = 0; x < n; x += 1) if (qr.isDark(y, x)) g.fillRect((x + QUIET) * cell, (y + QUIET) * cell, cell, cell);
    }
  };
}

export function wipe(canvas) {
  canvas.width = 0; // 픽셀 버퍼까지 버린다
  canvas.height = 0;
}

/** 밝은 화면과 어두운 배경을 나누는 값(Otsu)을 찾아 그 둘레만 남기고 검정·흰색으로 민다 */
function stretch(d) {
  const hist = new Uint32Array(256);
  const n = d.length / 4;
  let total = 0;
  for (let i = 0; i < d.length; i += 4) {
    const y = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
    d[i] = y;
    hist[y] += 1;
    total += y;
  }
  let count = 0;
  let sum = 0;
  let best = 0;
  let dark = 0;
  let light = 255;
  for (let i = 0; i < 256; i += 1) {
    count += hist[i];
    sum += i * hist[i];
    if (count && count < n) {
      const a = sum / count;
      const b = (total - sum) / (n - count);
      const v = count * (n - count) * (b - a) * (b - a);
      if (v > best) { best = v; dark = a; light = b; }
    }
  }
  const lo = dark + (light - dark) * 0.3;
  const gain = 255 / Math.max(1, (light - dark) * 0.4);
  for (let i = 0; i < d.length; i += 4) {
    const y = (d[i] - lo) * gain; // Uint8ClampedArray 가 0~255 로 자른다
    d[i] = y;
    d[i + 1] = y;
    d[i + 2] = y;
  }
}

const READ_LIMIT_MS = 4000; // 이 시간이 지나면 다음 크기를 더 보지 않는다
const nextFrame = () => new Promise((resolve) => { setTimeout(resolve, 0); });

/** 사진 파일 → QR 문자열. 못 찾거나 alive() 가 false 가 되면 null. 사진을 못 열면 ImageError, 라이브러리를 못 받으면 그 오류를 던진다 */
export async function readPhoto(file, alive = () => true) {
  if (!globalThis.jsQR) await load(READ_LIB); // UMD 라 전역 jsQR 로 들어온다
  const src = await decode(file);
  const w0 = src.width;
  const h0 = src.height;
  const canvas = document.createElement('canvas');
  const g = canvas.getContext('2d', { willReadFrequently: true });
  try {
    const seen = new Set();
    const until = Date.now() + READ_LIMIT_MS;
    for (const [side, levels] of PASSES) {
      const scale = Math.min(1, side / Math.max(w0, h0));
      const key = `${scale}|${levels}`;
      if (seen.has(key)) continue; // 작은 사진은 원본 크기로 한 번씩만
      seen.add(key);
      if (!alive() || Date.now() > until) return null;
      const w = Math.max(1, Math.round(w0 * scale));
      const h = Math.max(1, Math.round(h0 * scale));
      canvas.width = w;
      canvas.height = h;
      g.imageSmoothingQuality = 'high';
      g.fillStyle = '#fff';
      g.fillRect(0, 0, w, h);
      g.drawImage(src, 0, 0, w, h);
      let hit = null;
      try {
        const { data } = g.getImageData(0, 0, w, h);
        if (levels) stretch(data);
        hit = globalThis.jsQR(data, w, h, { inversionAttempts: 'dontInvert' });
      } catch (_) { /* 이 크기에서 실패 → 다음 크기 */ }
      if (hit && hit.data) return hit.data;
      await nextFrame(); // 화면이 멈추지 않게
    }
    return null;
  } finally {
    if (typeof src.close === 'function') src.close();
    wipe(canvas);
  }
}
