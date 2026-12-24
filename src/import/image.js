// B-030 이미지 전처리 (브라우저 전용): EXIF 회전 반영 → 긴 변 최대 1568px 로 축소(확대 없음) → JPEG 0.85 재인코딩.
// 재인코딩으로 위치정보 등 메타데이터가 빠진다. HEIC 등 디코드 실패는 안내 문구로 알린다.
import { MAX_BASE64 } from './claude.js';

export const MAX_SIDE = 1568;
export const JPEG_QUALITY = 0.85;

export class ImageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ImageError';
  }
}

const DECODE_FAIL = '이 사진 형식을 읽지 못했어요(HEIC 등). 스크린샷이나 JPEG 사진으로 다시 골라 주세요';

/** 사진 → 그릴 수 있는 이미지(EXIF 회전 반영). 실패하면 ImageError */
export async function decode(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch (_) { /* 옵션 미지원·디코드 실패 → img 로 재시도 */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new ImageError(DECODE_FAIL));
      img.src = url; // Safari 는 img 에 EXIF 회전을 기본 적용
    });
    if (!img.naturalWidth || !img.naturalHeight) throw new ImageError(DECODE_FAIL);
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      const s = String(r.result || '');
      const i = s.indexOf(',');
      resolve(i >= 0 ? s.slice(i + 1) : '');
    };
    r.onerror = () => reject(new ImageError('사진을 읽지 못했어요'));
    r.readAsDataURL(blob);
  });
}

/** File → { base64, mediaType: 'image/jpeg', width, height } */
export async function prepareImage(file) {
  if (!file || (file.type && !file.type.startsWith('image/'))) throw new ImageError('사진 파일만 올릴 수 있어요');
  const src = await decode(file);
  const w0 = src.width || src.naturalWidth;
  const h0 = src.height || src.naturalHeight;
  if (!w0 || !h0) throw new ImageError(DECODE_FAIL);
  const scale = Math.min(1, MAX_SIDE / Math.max(w0, h0));
  const w = Math.max(1, Math.round(w0 * scale));
  const h = Math.max(1, Math.round(h0 * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d');
  g.fillStyle = '#fff'; // 투명 PNG 캡쳐 대비
  g.fillRect(0, 0, w, h);
  g.drawImage(src, 0, 0, w, h);
  if (typeof src.close === 'function') src.close();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY));
  canvas.width = 0; // iOS 캔버스 메모리 즉시 해제
  canvas.height = 0;
  if (!blob) throw new ImageError(DECODE_FAIL);
  const base64 = await blobToBase64(blob);
  if (!base64) throw new ImageError(DECODE_FAIL);
  if (base64.length > MAX_BASE64) throw new ImageError('사진이 너무 커서 건너뛰었어요(10MB 초과)');
  return { base64, mediaType: 'image/jpeg', width: w, height: h };
}

export const OCR_MAX_SIDE = 2600; // 기기 안 OCR 은 작은 글씨를 위해 덜 줄인다(토스 캡쳐 1179×2556 은 그대로)

/**
 * B-035 기기 안 OCR 입력: File → ImageBitmap(EXIF 회전 반영, 긴 변 최대 OCR_MAX_SIDE, 흰 배경).
 * 반환한 ImageBitmap 은 워커로 전송(소유권 이동)된다.
 */
export async function prepareBitmap(file) {
  if (!file || (file.type && !file.type.startsWith('image/'))) throw new ImageError('사진 파일만 올릴 수 있어요');
  const src = await decode(file);
  const w0 = src.width || src.naturalWidth;
  const h0 = src.height || src.naturalHeight;
  if (!w0 || !h0) throw new ImageError(DECODE_FAIL);
  const scale = Math.min(1, OCR_MAX_SIDE / Math.max(w0, h0));
  const w = Math.max(1, Math.round(w0 * scale));
  const h = Math.max(1, Math.round(h0 * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, w, h);
  g.drawImage(src, 0, 0, w, h);
  if (typeof src.close === 'function') src.close();
  try {
    return await createImageBitmap(canvas);
  } catch (_) {
    throw new ImageError(DECODE_FAIL);
  } finally {
    canvas.width = 0; // iOS 캔버스 메모리 즉시 해제
    canvas.height = 0;
  }
}
