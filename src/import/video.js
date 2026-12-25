// B-044 스크롤 영상 → 거래 목록 (브라우저 전용). 영상은 이 기기 안에서만 열고, 어디로도 보내지 않는다.
// ① 0.2초마다 아주 작게 줄여 스크롤한 양을 잰다 ② 겹치면서 모두 덮는 최소한의 화면만 인식한다 ③ 이어 붙인다
// ④ 이어지지 않거나 줄이 빠진 것 같으면 그 사이 순간을 더 읽는다. 끝내 안 되면 어디인지 알려 준다.
//
// 아이폰 Safari 대비(실기기 확인 전, 문서·경험에 따른 추정): 화면에 붙어 있고 muted·playsinline 인 video 만 믿을 수 있고,
// 한 번 재생해야 첫 장면이 나오며, seeked 가 안 오거나 옛 장면이 그려질 수 있다.
import { recognize, releaseEngine, OcrError } from './ocr-local.js';
import {
  SIG_W, SIG_H, signature, isBlank, sameFrame, scrollArea, trackScroll, pickScreens, splitWrong, withEnds, between, centered,
} from './frames.js';
import {
  screenFromBoxes, stitch, sortSegments, findGaps, toCandidates, mergeUnparsed, flagOverlaps,
} from './stitch.js';

export const MAX_SECONDS = 180;
const SCAN_STEP = 0.2;
const FINEST = 0.04; // 이보다 촘촘히는 보지 않는다(60fps 영상의 2~3장)
const MAX_SCREENS = 90;
// 인식할 때의 화면 폭(px). 글자 크기에 따라 통째로 놓치는 줄이 달라서(sprint-5 측정) 다시 읽을 때는 다른 크기를 쓴다
const READ_WIDTH = 1100;
const RETRY_WIDTH = 720;
const SEEK_MS = 4000;
const OCR_MS = 90000; // 한 화면 인식이 이보다 길면 멈춘 것으로 본다

export class VideoError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'VideoError';
    this.code = code;
  }
}
const MSG = {
  long: '영상이 3분보다 길어요. 나눠서 녹화하거나 사진 앱에서 잘라 주세요',
  open: '이 영상은 열 수 없어요. 아이폰 화면 기록으로 다시 녹화해 주세요',
  stuck: '영상을 읽다가 멈췄어요. 다시 시도해 주세요',
  empty: '영상에서 거래를 찾지 못했어요. 이용내역 목록을 천천히 넘기며 녹화해 주세요',
};
const fail = (code) => new VideoError(code, MSG[code]);

export const isVideo = (f) => (f.type ? f.type.startsWith('video/') : /\.(mov|mp4|m4v|webm)$/i.test(f.name || ''));

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const checkAbort = (signal) => { if (signal && signal.aborted) throw new OcrError('aborted', ''); };

/** 앱이 뒤로 가 있으면 돌아올 때까지 기다린다 (그동안은 영상도 타이머도 믿을 수 없다) */
function whenVisible(signal) {
  if (document.visibilityState !== 'hidden') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      if (document.visibilityState === 'hidden' && !(signal && signal.aborted)) return;
      document.removeEventListener('visibilitychange', done);
      if (signal) signal.removeEventListener('abort', done);
      resolve();
    };
    document.addEventListener('visibilitychange', done);
    if (signal) signal.addEventListener('abort', done);
  });
}

/** 이벤트 하나를 기다린다. 시간이 지나면 false, 오류·취소는 던진다 */
function waitEvent(target, name, ms, signal) {
  return new Promise((resolve, reject) => {
    const end = (fn, v) => () => {
      clearTimeout(timer);
      target.removeEventListener(name, ok);
      target.removeEventListener('error', bad);
      if (signal) signal.removeEventListener('abort', stop);
      fn(v);
    };
    const ok = end(resolve, true);
    const bad = end(reject, fail('open'));
    const stop = end(reject, new OcrError('aborted', ''));
    const timer = setTimeout(end(resolve, false), ms);
    target.addEventListener(name, ok);
    target.addEventListener('error', bad);
    if (signal) signal.addEventListener('abort', stop);
  });
}

/** 영상 하나를 열어 원하는 순간의 화면을 꺼내 준다. 화면은 한 번에 한 장만 만든다 */
class Player {
  constructor(file, signal) {
    this.url = URL.createObjectURL(file);
    this.signal = signal;
    this.small = document.createElement('canvas');
    this.small.width = SIG_W;
    this.small.height = SIG_H;
    this.g = this.small.getContext('2d', { willReadFrequently: true });
    this.g.imageSmoothingQuality = 'medium';
    this.video = null;
  }

  async open() {
    const v = document.createElement('video');
    this.video = v;
    v.muted = true;
    v.playsInline = true;
    v.setAttribute('muted', '');
    v.setAttribute('playsinline', '');
    v.preload = 'auto';
    v.className = 'video-reader';
    v.setAttribute('aria-hidden', 'true');
    v.tabIndex = -1;
    document.body.append(v);
    const loaded = waitEvent(v, 'loadeddata', 8000, this.signal);
    v.src = this.url;
    v.load();
    if (!(await loaded) && v.readyState < 1) throw fail('open');
    if (!Number.isFinite(v.duration) || v.duration <= 0 || !v.videoWidth) throw fail('open');
    if (v.duration > MAX_SECONDS + 1) throw fail('long');
    try { // 짧게 재생해야 장면이 그려지는 경우
      await Promise.race([v.play(), sleep(1500)]);
    } catch (_) { /* 저전력 모드 등 자동 재생 거부 → 그대로 seek 만 쓴다 */ }
    v.pause();
    this.duration = v.duration;
    this.width = v.videoWidth;
    this.height = v.videoHeight;
  }

  closeVideo() {
    const v = this.video;
    this.video = null;
    if (!v) return;
    try { v.pause(); v.removeAttribute('src'); v.load(); } catch (_) { /* 무시 */ }
    v.remove();
  }

  close() {
    this.closeVideo();
    URL.revokeObjectURL(this.url);
    this.small.width = 0; // iOS 캔버스 메모리 즉시 해제
    this.small.height = 0;
  }

  async seek(t) {
    for (let n = 0; n < 4; n += 1) {
      await whenVisible(this.signal);
      checkAbort(this.signal);
      try {
        if (n === 2) { this.closeVideo(); await this.open(); } // 뒤로 갔다 온 뒤 영상이 비워졌을 수 있다
        const v = this.video;
        if (!v) throw fail('stuck');
        const done = waitEvent(v, 'seeked', SEEK_MS, this.signal);
        v.currentTime = Math.min(t + n * 0.002, Math.max(0, this.duration - 0.001));
        if ((await done) && v.readyState >= 2) return;
      } catch (e) {
        if (e.code === 'aborted' || n === 3) throw e;
      }
    }
    throw fail('stuck');
  }

  look() {
    this.g.drawImage(this.video, 0, 0, SIG_W, SIG_H);
    return signature(this.g.getImageData(0, 0, SIG_W, SIG_H).data);
  }

  /** t 의 무늬. 첫 장면이 비어 있으면 조금 기다렸다 다시 본다 */
  async scan(t) {
    await this.seek(t);
    let sig = this.look();
    for (let n = 0; t < 0.1 && n < 5 && isBlank(sig); n += 1) { await sleep(80); sig = this.look(); }
    return sig;
  }

  /** 순간 s 의 화면에서 area(칸) 만 잘라낸 그림. 훑을 때 본 장면과 다르면(늦게 그려짐) 잠시 기다린다 */
  async grab(s, area, readWidth) {
    await this.seek(s.t);
    for (let n = 0; n < 6 && !sameFrame(this.look(), s.sig); n += 1) await sleep(60);
    const y = Math.round((area.top / SIG_H) * this.height);
    const h = Math.round((area.bottom / SIG_H) * this.height) - y;
    const scale = readWidth / this.width;
    const c = document.createElement('canvas'); // 줄인 크기로 바로 그린다(원래 크기 그림을 만들지 않는다)
    c.width = Math.round(this.width * scale);
    c.height = Math.round(h * scale);
    try {
      const g = c.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(this.video, 0, y, this.width, h, 0, 0, c.width, c.height);
      return await createImageBitmap(c);
    } finally {
      c.width = 0; // iOS 캔버스 메모리 즉시 해제
      c.height = 0;
    }
  }
}

/** 읽는 동안 화면이 꺼지지 않게 (지원하는 기기만). 뒤로 갔다 오면 풀리므로 다시 건다 */
function keepAwake() {
  let lock = null;
  let on = true;
  const ask = async () => {
    if (!on || !navigator.wakeLock || document.visibilityState !== 'visible') return;
    try {
      const l = await navigator.wakeLock.request('screen');
      if (on) lock = l;
      else l.release().catch(() => {});
    } catch (_) { /* 저전력 모드 등 */ }
  };
  ask();
  document.addEventListener('visibilitychange', ask);
  return () => {
    on = false;
    document.removeEventListener('visibilitychange', ask);
    if (lock) lock.release().catch(() => {});
  };
}

/** 한 화면 인식. 멈춘 것 같으면(앱이 뒤로 갔다 온 뒤 워커가 죽은 경우 등) 한 번 다시 한다 */
async function recognizeFrame(player, s, area, readWidth, signal) {
  for (let n = 0; ; n += 1) {
    const bmp = await player.grab(s, area, readWidth);
    const { width, height } = bmp; // 넘기고 나면 0 이 된다
    let timer = 0;
    try {
      const hung = new Promise((_, reject) => { timer = setTimeout(() => reject(fail('stuck')), OCR_MS); });
      return { boxes: await Promise.race([recognize(bmp, { signal }), hung]), width, height };
    } catch (e) {
      if (n >= 1 || (signal && signal.aborted) || e.code === 'unsupported') throw e;
      releaseEngine();
      await whenVisible(signal);
    } finally {
      clearTimeout(timer);
    }
  }
}

const dayText = (d) => `${Number(d.slice(5, 7))}월 ${Number(d.slice(8, 10))}일`;

/** 끊긴 곳 안내: 위·아래에서 가장 가까운 날짜 */
function placeText(above, below) {
  if (above && below) return above === below ? `${dayText(above)} 근처` : `${dayText(above)}과 ${dayText(below)} 사이`;
  if (above || below) return `${dayText(above || below)} 근처`;
  return '목록';
}

/**
 * 영상을 읽는다. onProgress({ phase: 'scan', ratio } | { phase: 'read', done, total, found }).
 * 취소(signal)하면 그때까지 읽은 결과를 stopped: true 로 돌려준다.
 * 반환 { candidates, unparsed, notes[], screens, stopped }
 */
export async function readVideo(file, { today, memberNames, signal, onProgress = () => {}, list = 'v' }) {
  const release = keepAwake();
  const player = new Player(file, signal);
  const samples = [];
  const read = new Map(); // 순간 → 화면
  const notes = [];
  let area = null;
  let stopped = false;
  try {
    try {
      await player.open();
      const cache = new Map();
      for (let t = 0.01; t < player.duration - 0.02; t += SCAN_STEP) {
        samples.push({ t, sig: await player.scan(t) });
        onProgress({ phase: 'scan', ratio: t / player.duration });
      }
      if (!samples.length || samples.every((s) => isBlank(s.sig))) throw fail('open');
      area = scrollArea(samples.map((s) => s.sig));
      const limit = samples.length * 2;
      for (;;) { // 스크롤을 못 잰 구간은 사이를 더 본다
        const extra = [];
        for (const i of trackScroll(samples, area, cache)) {
          const [a, b] = [samples[i], samples[i + 1]];
          if (b.t - a.t > FINEST && samples.length + extra.length < limit) extra.push((a.t + b.t) / 2);
        }
        if (!extra.length) break;
        for (const t of extra) samples.push({ t, sig: await player.scan(t) });
        samples.sort((a, b) => a.t - b.t);
      }
      await readScreens(player, samples, area, read, { today, memberNames, signal, onProgress, notes });
    } catch (e) {
      if (!(signal && signal.aborted)) {
        if (![...read.values()].some((s) => s.rows.length)) throw e;
        notes.push(`${e instanceof VideoError || e instanceof OcrError ? e.message : MSG.stuck}. 읽은 데까지만 보여 드려요`);
      }
      stopped = true;
    }
  } finally {
    player.close();
    release();
  }
  const { order, screens, segs } = assemble(read, samples);
  const groups = segs.map((s, i) => toCandidates(s, `${list}${i}`));
  const candidates = flagOverlaps(groups).flat();
  if (!candidates.length && !stopped) throw fail('empty');
  notes.push(...missingNotes(order, screens, segs));
  return { candidates, unparsed: mergeUnparsed(screens, segs), notes, screens: read.size, stopped };
}

/** 지금까지 읽은 화면을 시간순으로 이어 붙인다 */
function assemble(read, samples) {
  const order = [...read.keys()].sort((a, b) => a.t - b.t);
  const screens = order.map((s) => read.get(s));
  const last = samples[samples.length - 1];
  return { order, screens, segs: sortSegments(stitch(screens), !!last && last.pos < 0) };
}

async function readScreens(player, samples, area, read, { today, memberNames, signal, onProgress, notes }) {
  const unit = (player.height / SIG_H / player.width) * 1000; // 칸 → 폭 1000 기준 위치
  const cropped = area.bottom - area.top < SIG_H;
  let total = 0;
  const count = () => assemble(read, samples).segs.reduce((n, s) => n + s.nodes.length, 0);
  let found = 0;
  const readOne = async (s, readWidth = Math.min(READ_WIDTH, player.width)) => {
    if (read.has(s)) return;
    onProgress({ phase: 'read', done: read.size, total, found });
    const { boxes, width, height: h } = await recognizeFrame(player, s, area, readWidth, signal);
    checkAbort(signal);
    // 자른 경계에 걸친 글자는 반만 보여 잘못 읽힌다
    const whole = cropped ? boxes.filter((b) => b.y > 2 && b.y + b.h < h - 2) : boxes;
    const sc = screenFromBoxes(whole, { today, memberNames, width });
    read.set(s, { ...sc, height: (h / width) * 1000, at: s.pos * unit, track: s.track });
    found = count();
    onProgress({ phase: 'read', done: read.size, total, found });
  };

  let picks = pickScreens(samples, area);
  for (let n = 0; n < 4 && splitWrong(samples, picks, area); n += 1) picks = pickScreens(samples, area);
  picks = withEnds(samples, picks, area);
  if (picks.length > MAX_SCREENS) {
    picks = picks.slice(0, MAX_SCREENS);
    notes.push('영상이 길어 뒤쪽은 읽지 않았어요. 나눠서 녹화해 주세요');
  }
  total = picks.length;
  if (total > 8) { // 엉뚱한 영상이면 끝까지 읽지 않고 멈춘다
    for (const r of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      await readOne(picks[Math.floor(total * r)]);
      if (found) break;
    }
    if (!found) throw fail('empty');
  }
  for (const s of picks) await readOne(s);

  // 끊긴 곳·빠진 줄을 더 읽는다
  const used = new Set(picks);
  let budget = Math.max(6, Math.ceil(picks.length * 0.6));
  const tries = new Map();
  for (let round = 0; round < 4 && budget > 0; round += 1) {
    const { order, screens, segs } = assemble(read, samples);
    const extra = [];
    const want = (s) => { if (s && budget > 0 && !used.has(s)) { used.add(s); extra.push(s); budget -= 1; } };
    for (const [a, b] of breaks(order, screens, segs)) want(between(samples, a, b, used));
    for (const seg of segs) {
      for (const gap of findGaps(seg, screens)) {
        const near = seg.screens.reduce((p, q) => {
          const mid = (x) => Math.abs(x.off + ((area.bottom - area.top) / 2) * unit - gap.y);
          return mid(q) < mid(p) ? q : p;
        });
        const s = order[near.index];
        const pos = (gap.y - near.off) / unit + s.pos; // 빠진 자리(칸)
        const key = `${s.track}|${Math.round(pos / 10)}`;
        if ((tries.get(key) || 0) >= 2) continue;
        tries.set(key, (tries.get(key) || 0) + 1);
        want(centered(samples, s.track, pos, area, used));
      }
    }
    if (!extra.length) break;
    total = read.size + extra.length;
    for (const s of extra) await readOne(s, player.width > RETRY_WIDTH * 1.25 ? RETRY_WIDTH : player.width * 1.4);
  }
}

/** 끝내 이어지지 않은 곳과 못 읽은 줄이 어디쯤인지 */
function missingNotes(order, screens, segs) {
  const notes = [];
  const byIndex = new Map(segs.flatMap((s) => s.screens.map((x) => [x.index, s])));
  const done = segs.map((s) => toCandidates(s, ''));
  const edge = (seg, from, step) => { const c = done[segs.indexOf(seg)]; for (let i = from; i >= 0 && i < c.length; i += step) if (c[i].date) return c[i].date; return null; };
  const seen = new Set();
  for (const [a, b] of breaks(order, screens, segs)) {
    const pair = [byIndex.get(order.indexOf(a)), byIndex.get(order.indexOf(b))].sort((x, y) => segs.indexOf(x) - segs.indexOf(y));
    const text = placeText(edge(pair[0], pair[0].nodes.length - 1, -1), edge(pair[1], 0, 1));
    if (!seen.has(text)) { seen.add(text); notes.push(`${text}의 중간이 빠졌을 수 있어요. 확인해 주세요`); }
  }
  for (const seg of segs) {
    for (const gap of findGaps(seg, screens)) {
      const text = placeText(edge(seg, gap.i, -1), edge(seg, gap.i + 1, 1));
      if (!seen.has(text)) { seen.add(text); notes.push(`${text}에 읽지 못한 줄이 있을 수 있어요. 확인해 주세요`); }
    }
  }
  return notes;
}

/** 이웃해서 읽었는데 이어지지 않은 두 순간 [[a, b]] (거래가 없는 화면은 건너뛴다) */
function breaks(order, screens, segs) {
  const seg = new Map(segs.flatMap((s, i) => s.screens.map((x) => [x.index, i])));
  const out = [];
  let prev = -1;
  order.forEach((s, i) => {
    if (!screens[i].rows.length) return;
    if (prev >= 0 && seg.get(prev) !== seg.get(i)) out.push([order[prev], s]);
    prev = i;
  });
  return out;
}
