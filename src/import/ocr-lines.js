// B-035 기기 안 OCR 결과(글자 상자) → 줄 텍스트 (순수 함수, DOM 없음 · jsc 테스트).
// - 세로로 50% 이상 겹치는 상자를 한 줄로 묶는다(겹침 / 둘 중 작은 높이).
// - 줄 안에서는 x 순서로 공백 1칸을 넣어 잇고, 줄은 y 순서로 '\n' 으로 잇는다.
// - 줄 사이 세로 간격이 보통 글자 높이보다 크게 벌어지면 빈 줄 1개를 넣어 문단(문자 말풍선·영수증 덩어리)을 나눈다.
//   parser.js 는 빈 줄을 덩어리 경계로 쓴다.

export const LINE_OVERLAP = 0.5;
export const PARAGRAPH_GAP = 1.2; // 줄 간격 > 중앙값 글자 높이 × 1.2 이면 빈 줄

/** PaddleOCR poly([[x,y]×4]) → { x, y, w, h } (축 정렬 외접 사각형) */
export function polyToBox(poly) {
  if (!Array.isArray(poly) || !poly.length) return null;
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  for (const p of poly) {
    const x = Array.isArray(p) ? Number(p[0]) : Number(p && p.x);
    const y = Array.isArray(p) ? Number(p[1]) : Number(p && p.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function valid(b) {
  return b && typeof b.text === 'string' && b.text.trim() !== ''
    && [b.x, b.y, b.w, b.h].every(Number.isFinite) && b.h > 0 && b.w >= 0;
}

function overlapRatio(aTop, aBot, bTop, bBot) {
  const ov = Math.min(aBot, bBot) - Math.max(aTop, bTop);
  const minH = Math.min(aBot - aTop, bBot - bTop);
  return minH > 0 ? ov / minH : 0;
}

function median(nums) {
  if (!nums.length) return 0;
  const s = [...nums].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * 글자 상자 → 줄 배열 [{ text, top, bottom, boxes }] (y 순서)
 * 줄의 세로 범위는 상자들의 평균 top/bottom 으로 둔다(겹친 줄이 사슬처럼 커지지 않게).
 */
export function groupLines(boxes) {
  const list = (Array.isArray(boxes) ? boxes : []).filter(valid)
    .map((b) => ({ text: b.text.replace(/\s+/g, ' ').trim(), x: b.x, y: b.y, w: b.w, h: b.h }))
    .sort((a, b) => (a.y + a.h / 2) - (b.y + b.h / 2) || a.x - b.x);
  const lines = [];
  for (const b of list) {
    let best = null;
    let bestR = 0;
    for (const ln of lines) {
      const r = overlapRatio(ln.top, ln.bottom, b.y, b.y + b.h);
      if (r >= LINE_OVERLAP && r > bestR) { best = ln; bestR = r; }
    }
    if (best) {
      best.boxes.push(b);
      const n = best.boxes.length;
      best.top += (b.y - best.top) / n;
      best.bottom += (b.y + b.h - best.bottom) / n;
    } else {
      lines.push({ top: b.y, bottom: b.y + b.h, boxes: [b] });
    }
  }
  for (const ln of lines) {
    ln.boxes.sort((a, b) => a.x - b.x);
    ln.text = ln.boxes.map((b) => b.text).join(' ');
  }
  return lines.sort((a, b) => (a.top + a.bottom) - (b.top + b.bottom));
}

/** 글자 상자 → [{ text, y(세로 가운데) }]. 문단 사이의 빈 줄은 text '' */
export function layoutLines(boxes) {
  const lines = groupLines(boxes);
  const unit = median(lines.map((l) => l.bottom - l.top));
  const out = [];
  lines.forEach((ln, i) => {
    if (i > 0 && unit > 0 && ln.top - lines[i - 1].bottom > unit * PARAGRAPH_GAP) out.push({ text: '', y: ln.top });
    out.push({ text: ln.text, y: (ln.top + ln.bottom) / 2 });
  });
  return out;
}

/** 글자 상자 → 텍스트 (parsePaste 입력) */
export function boxesToText(boxes) {
  return layoutLines(boxes).map((l) => l.text).join('\n');
}

/** PaddleOCR 결과 items([{ poly, text, score }]) → 글자 상자[] */
export function itemsToBoxes(items) {
  const out = [];
  for (const it of Array.isArray(items) ? items : []) {
    if (!it || typeof it.text !== 'string') continue;
    const b = polyToBox(it.poly);
    if (b) out.push({ text: it.text, ...b });
  }
  return out;
}
