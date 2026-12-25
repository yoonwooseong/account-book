// B-044 스크롤 영상에서 어느 순간을 읽을지 고른다 (순수 함수, DOM 없음 · jsc 테스트).
// 영상의 순간마다 아주 작게 줄인 흑백 그림(무늬)을 받아, 이웃한 무늬를 세로로 밀어 보며 스크롤한 양을 잰다.
// 단위: '칸' = 무늬의 세로 1줄 (화면 높이의 1/SIG_H).

export const SIG_W = 24;
export const SIG_H = 656;

const MAX_SHIFT = 0.75; // 한 번에 잴 수 있는 스크롤(목록 영역 높이의 비율). 넘으면 사이 순간을 더 본다
const SURE = 0.75; // 가장 잘 맞는 자리의 차이가 다음 자리의 이 비율보다 작아야 믿는다
const FAR = 0.4; // 이보다(목록 영역 높이의 비율) 많이 움직였으면 겹친 부분이 적어 우연히 맞을 수 있다
const CLEAR = 0.55; // 많이 움직였을 때 믿는 비율. 조금 움직였어도 이보다 흐리면 사이 순간을 더 본다
const CLEAN = 2.5; // 같은 내용으로 볼 만한 평균 차이(밝기 0~255)
const NEAR = 8; // 같은 자리로 보는 범위(칸)
const STILL = 1.5; // 이만큼도 안 다르면 멈춘 줄로 본다(밝기 0~255)
const STEP = 0.7; // 이웃한 두 화면의 간격(목록 영역 높이의 비율). 나머지가 겹쳐서 이어 붙일 근거가 된다

/** RGBA 픽셀 → 무늬 */
export function signature(rgba) {
  const out = new Uint8Array(rgba.length / 4);
  for (let i = 0; i < out.length; i += 1) out[i] = rgba[i * 4 + 1];
  return out;
}

/** 아무것도 그려지지 않은 화면인가 (아이폰에서 첫 장면이 비어 나올 때) */
export function isBlank(sig) {
  let min = 255;
  let max = 0;
  for (const v of sig) { if (v < min) min = v; if (v > max) max = v; }
  return max - min < 4;
}

/** 두 무늬의 평균 차이. b 의 y 줄 = a 의 y+s 줄 */
function difference(a, b, s, top, bottom, skip = 1) {
  const y0 = Math.max(top, top - s);
  const y1 = Math.min(bottom, bottom - s);
  let sum = 0;
  let n = 0;
  for (let y = y0; y < y1; y += skip) {
    const p = (y + s) * SIG_W;
    const q = y * SIG_W;
    for (let x = 0; x < SIG_W; x += 1) sum += Math.abs(a[p + x] - b[q + x]);
    n += SIG_W;
  }
  return n ? sum / n : Infinity;
}

export const sameFrame = (a, b) => difference(a, b, 0, 0, SIG_H) < STILL;

/**
 * 스크롤되는 영역 { top, bottom }. 화면이 움직이는 동안에도 그대로인 위·아래 줄(상태 막대, 고정 머리글, 하단 막대)은 뺀다.
 * 움직임이 거의 없거나 결과가 이상하면 화면 전체를 쓴다.
 */
export function scrollArea(sigs) {
  const still = new Float32Array(SIG_H);
  let moving = 0;
  for (let k = 1; k < sigs.length; k += 1) {
    const [a, b] = [sigs[k - 1], sigs[k]];
    const line = new Float32Array(SIG_H);
    let changed = 0;
    for (let y = 0; y < SIG_H; y += 1) {
      let d = 0;
      for (let x = y * SIG_W; x < (y + 1) * SIG_W; x += 1) d += Math.abs(a[x] - b[x]);
      line[y] = d / SIG_W;
      if (line[y] > STILL) changed += 1;
    }
    if (changed < SIG_H * 0.35) continue;
    moving += 1;
    for (let y = 0; y < SIG_H; y += 1) if (line[y] <= STILL) still[y] += 1;
  }
  const whole = { top: 0, bottom: SIG_H };
  if (moving < 3) return whole;
  // 빈 줄끼리 겹쳐 가만히 있는 것처럼 보이는 목록 줄이 있다. 거의 늘 그대로인 줄만 고정된 것으로 본다(첫 행이 잘려 사라지지 않게)
  const moves = (y) => y >= 0 && y < SIG_H && still[y] / moving < 0.8;
  let top = 0;
  while (top < SIG_H && ![0, 1, 2, 3, 4, 5].every((i) => moves(top + i))) top += 1;
  let bottom = SIG_H;
  while (bottom > 0 && ![1, 2, 3, 4, 5, 6].every((i) => moves(bottom - i))) bottom -= 1;
  // 고정 막대의 그림자·번진 경계에 걸친 글자는 잘못 읽히므로 2칸씩 안쪽만 쓴다
  return bottom - top >= SIG_H * 0.4 ? { top: top + 2, bottom: bottom - 2 } : whole;
}

/** a → b 사이에 내용이 위로 올라간 양(칸, 아래로 내리면 +) 과 그 값을 믿을 수 있는지(sure), 뚜렷한지(clear) */
export function shiftBetween(a, b, { top, bottom }) {
  if (difference(a, b, 0, top, bottom, 2) < 0.25) return { shift: 0, sure: true, clear: true, low: 0 };
  const max = Math.floor((bottom - top) * MAX_SHIFT);
  const cost = [];
  let best = 0;
  for (let s = -max; s <= max; s += 1) { // 한 줄 걸러 비교하고, 가까운 자리만 다시 자세히 본다
    cost.push(difference(a, b, s, top, bottom, 3));
    if (cost[s + max] < cost[best]) best = s + max;
  }
  let shift = best - max;
  let low = Infinity;
  for (let s = Math.max(-max, best - max - 2); s <= Math.min(max, best - max + 2); s += 1) {
    const d = difference(a, b, s, top, bottom);
    if (d < low) { low = d; shift = s; }
  }
  let next = Infinity;
  cost.forEach((c, i) => { if (Math.abs(i - best) > NEAR && c < next) next = c; });
  // 꽤 움직였는데 차이가 남아 있으면 비슷한 다른 줄에 맞았을 수 있다(그때는 사이 순간을 더 본다)
  const clear = low < next * CLEAR && (low < CLEAN || Math.abs(shift) < (bottom - top) * 0.15);
  return { shift, sure: low < next * CLEAR || (low < next * SURE && Math.abs(shift) < (bottom - top) * FAR), clear, low };
}

/** a 에서 shift 만큼 넘긴 화면이 b 인가. 그 자리의 차이가 가장 잘 맞는 자리와 비슷해야 한다 */
function covers(a, b, shift, area) {
  const best = shiftBetween(a, b, area).low;
  let here = Infinity;
  for (let s = shift - 3; s <= shift + 3; s += 1) here = Math.min(here, difference(a, b, s, area.top, area.bottom));
  return here <= best * 1.3 + 0.3;
}

/**
 * 순간들 [{ t, sig }](시간순) 사이의 스크롤을 잰다. 이미 잰 구간은 cache(Map)에서 가져온다.
 * 각 순간에 pos(칸), track(잴 수 없을 만큼 바뀌면 새 번호), speed(칸/초) 를 적고,
 * 사이를 더 봐야 하는 구간 [i, i+1] 의 i 를 돌려준다(못 쟀거나, 한 번에 너무 많이 넘어가 고를 화면이 모자란 곳).
 */
export function trackScroll(samples, area, cache) {
  const wide = (area.bottom - area.top) * STEP * 0.8;
  const more = [];
  let pos = 0;
  let track = 0;
  samples.forEach((s, i) => {
    s.speed = 0;
    if (i > 0) {
      const a = samples[i - 1];
      const key = `${a.t}|${s.t}`;
      if (!cache.has(key)) cache.set(key, shiftBetween(a.sig, s.sig, area));
      const m = cache.get(key);
      if (m.sure) pos += m.shift;
      else { track += 1; pos = 0; }
      if (!m.clear || Math.abs(m.shift) > wide) more.push(i - 1);
      s.speed = m.sure ? Math.abs(m.shift) / (s.t - a.t) : 1e4;
      a.speed = Math.max(a.speed, s.speed);
    }
    s.pos = pos;
    s.track = track;
  });
  return more;
}

const slowest = (list) => list.reduce((a, b) => (b.speed < a.speed ? b : a));

/**
 * 읽을 순간 고르기: 지나간 자리를 모두 덮는 가장 적은 화면. 되돌아간 구간은 다시 읽지 않고, 같은 자리면 느리게 지나간 순간을 고른다.
 */
export function pickScreens(samples, area) {
  const step = (area.bottom - area.top) * STEP;
  const tracks = new Map();
  for (const s of samples) {
    if (!tracks.has(s.track)) tracks.set(s.track, []);
    tracks.get(s.track).push(s);
  }
  const picks = [];
  for (const all of tracks.values()) {
    const list = [...all].sort((a, b) => a.pos - b.pos);
    const last = list[list.length - 1].pos;
    let cur = slowest(list.filter((s) => s.pos <= list[0].pos + 2));
    picks.push(cur);
    while (last - cur.pos > 2) {
      const from = cur.pos;
      const ahead = list.filter((s) => s.pos > from);
      const reach = ahead.filter((s) => s.pos <= from + step);
      const end = ahead.filter((s) => s.pos >= last - 2 && s.pos <= from + step);
      const good = reach.filter((s) => s.pos >= from + step * 0.8);
      if (end.length) cur = slowest(end);
      else if (good.length) cur = slowest(good);
      else cur = reach.length ? reach[reach.length - 1] : ahead[0];
      picks.push(cur);
    }
  }
  return picks.sort((a, b) => a.t - b.t);
}

/**
 * 고른 화면(picks)이 나머지 순간을 정말 덮는지 다시 본다. 빠르게 넘긴 목록은 비슷한 줄끼리 우연히 맞아 스크롤 양을 잘못 잴 수 있고,
 * 그러면 읽지 않은 화면을 읽은 것으로 친다. 가장 가까운 고른 화면과 잰 자리에서 맞지 않는 순간들은 새 track 으로 떼어 낸다.
 * 떼어 낸 것이 있으면 true (화면을 다시 골라야 한다)
 */
export function splitWrong(samples, picks, area) {
  const read = new Set(picks);
  const base = Math.max(...samples.map((s) => s.track));
  let next = base;
  let run = null; // 이어서 어긋난 순간들 { track, id, pos }
  let last = null; // 바로 앞 순간과 그 판정
  samples.forEach((s) => {
    if (read.has(s)) { run = null; last = null; return; }
    let wrong;
    if (last && last.from === s.track && last.pos === s.pos && sameFrame(last.s.sig, s.sig)) wrong = last.wrong;
    else {
      const p = picks.filter((x) => x.track === s.track).reduce((a, b) => (a && Math.abs(a.pos - s.pos) <= Math.abs(b.pos - s.pos) ? a : b), null);
      wrong = !!p && !covers(p.sig, s.sig, s.pos - p.pos, area);
    }
    last = { s, from: s.track, pos: s.pos, wrong };
    if (!wrong) { run = null; return; }
    if (!run || run.track !== s.track) { next += 1; run = { track: s.track, id: next }; }
    s.track = run.id;
  });
  return next > base;
}

/** 영상의 처음과 끝 순간은 목록의 맨 위·맨 아래인 때가 많다. 이미 고른 화면과 같은 자리가 아니면 더한다 */
export function withEnds(samples, picks, area) {
  const same = (s) => picks.some((p) => p === s || (p.track === s.track && Math.abs(p.pos - s.pos) <= 4 && covers(p.sig, s.sig, s.pos - p.pos, area)));
  const extra = [...new Set([samples[0], samples[samples.length - 1]])].filter((s) => !same(s));
  return [...picks, ...extra].sort((a, b) => a.t - b.t);
}

/** 두 화면 사이를 메울 순간. 같은 구간이면 자리의 가운데, 아니면 시간의 가운데. 쓸 만한 순간이 없으면 null */
export function between(samples, a, b, used) {
  const free = samples.filter((s) => !used.has(s));
  const same = a.track === b.track;
  const [lo, hi] = same ? [Math.min(a.pos, b.pos), Math.max(a.pos, b.pos)] : [Math.min(a.t, b.t), Math.max(a.t, b.t)];
  const val = (s) => (same ? s.pos : s.t);
  const list = free.filter((s) => (!same || s.track === a.track) && val(s) > lo && val(s) < hi);
  if (!list.length) return null;
  const mid = (lo + hi) / 2;
  const near = Math.min(...list.map((s) => Math.abs(val(s) - mid)));
  return slowest(list.filter((s) => Math.abs(val(s) - mid) <= near + (hi - lo) * 0.1));
}

/** 자리 y(칸, 화면 a 와 같은 좌표)가 화면 가운데쯤 오는 순간. 이미 읽은 화면과 거의 같은 자리는 뺀다 */
export function centered(samples, track, y, area, used) {
  const taken = [...used].filter((s) => s.track === track);
  const list = samples.filter((s) => s.track === track && !used.has(s) && !taken.some((u) => Math.abs(u.pos - s.pos) < 10));
  const size = area.bottom - area.top;
  const inside = list.filter((s) => y - s.pos > size * 0.12 && y - s.pos < size * 0.88);
  if (!inside.length) return null;
  const off = (s) => Math.abs(y - s.pos - size * 0.45);
  const near = Math.min(...inside.map(off));
  return slowest(inside.filter((s) => off(s) <= near + size * 0.1));
}
