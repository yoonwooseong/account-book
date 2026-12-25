// B-044 여러 화면(스크롤 영상의 순간들, 여러 장 캡쳐)에서 읽은 거래를 한 목록으로 이어 붙인다 (순수 함수, DOM 없음 · jsc 테스트).
//
// - 화면마다 한두 줄은 못 읽거나 한 글자씩 다르게 읽는다. 금액+시각을 강한 근거로, 이름은 비슷한 정도로 본다.
// - 글자 위치를 알면(기기 안 인식) 두 화면을 '세로로 얼마나 밀면 겹치는가' 로 맞춘다. 같은 결제가 여러 번 있어도 자리로 구분된다.
//   위치를 모르거나(AI 인식) 크기가 다른 화면이면 순서로 맞춘다(빠진 줄을 허용하는 정렬).
// - 근거가 약하면 합치지 않는다. 진짜 거래가 사라지는 것보다 두 번 보이는 편이 낫다(검토 화면에서 '중복 의심').
import { parsePaste, pasteLines, headerDate } from './parser.js';
import { layoutLines } from './ocr-lines.js';
import { normalizeMerchant } from './normalize.js';

/** 이어 붙이는 종류. 영수증 등은 화면 1장 = 1건이라 대상이 아니다 */
export const LIST_KINDS = ['card_list', 'toss', 'card_sms'];

const TOL = 0.3; // 같은 줄로 보는 위치 차이 (줄 간격의 비율)
const LINK = 1.6; // 이보다 벌어지면 사이에 못 읽은 줄이 있을 수 있다
const HEAD_LINK = 1.25; // 날짜 머리글이 따로 있는 목록: 이보다 벌어졌는데 머리글이 없으면 머리글을 못 읽은 것일 수 있다
const SAME_NAME = 0.6;
const LOOSE_RE = /\d\s*원|\d{1,2}:\d{2}|\d\s*(?:USD|EUR|JPY)/i; // 거래 줄의 조각으로 보이는 글자
const MONEY_RE = /(\d{1,3}(?:,\d{3})+|\d+(?=\s*원))/;

const quantile = (list, q) => {
  const s = [...list].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length * q)] : 0;
};
const median = (list) => quantile(list, 0.5);

function editDistance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    for (let j = 1; j <= b.length; j += 1) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/** 이름이 비슷한 정도 0~1 */
export function similarity(a, b) {
  const x = normalizeMerchant(a) || String(a || '');
  const y = normalizeMerchant(b) || String(b || '');
  if (!x || !y) return 0.5;
  return x === y ? 1 : 1 - editDistance(x, y) / Math.max(x.length, y.length);
}

// ---------- 화면 → 행 ----------

const rowOf = (c, y) => ({
  y,
  time: c.time || '',
  own: c.dated && c.date ? c.date : null, // 이 행이나 바로 위 머리글에 적혀 있던 날짜
  inRow: !!c.inRow,
  date: c.date || null, // 윗줄에서 이어받은 날짜 포함
  money: c.amount != null ? String(c.amount) : (c.money || ''),
  name: c.merchant || '',
  kind: c.kind,
  type: c.type,
  cancel: c.flags.includes('cancel'),
  cand: c,
});

/**
 * 글자 상자 → 화면. y 는 폭을 1000 으로 맞춘 값.
 * - rows: 이어 붙일 행(날짜 머리글이 화면 밖인 행은 날짜 없이). heads: 날짜 머리글 [{ y, date }]
 * - loose: 거래로 읽지 못한 조각 줄(시각만 있음 등) — 빠진 줄을 찾는 단서
 * - lost: 금액이 있는데 거래로 못 읽은 줄 [{ text, y, bare(금액을 못 읽고 이름만 남은 줄) }]
 * - candidates, unparsed: 이어 붙이지 않을 때 쓰는 보통 결과(붙여넣기와 같은 규칙). mixed: 영수증 등이 섞여 이어 붙일 수 없음
 */
export function screenFromBoxes(boxes, { today, memberNames, width = 1000 }) {
  const layout = layoutLines(boxes);
  const text = layout.map((l) => l.text).join('\n');
  const { candidates, unparsed } = parsePaste(text, { today, memberNames });
  const got = parsePaste(text, { today, memberNames, list: true });
  const lines = pasteLines(text);
  const unit = 1000 / width;
  const yOf = (i) => layout[i].y * unit;
  const listed = got.candidates.filter((c) => LIST_KINDS.includes(c.kind));
  const rows = listed.map((c) => rowOf(c, yOf(c.at[0]))).sort((a, b) => a.y - b.y);
  const used = new Set(listed.flatMap((c) => c.at));
  const heads = [];
  lines.forEach((l, i) => { const date = l ? headerDate(l, today) : undefined; if (date !== undefined) heads.push({ y: yOf(i), date }); });
  const dates = fillDates({ nodes: rows, heads });
  const pitch = pitchOf({ nodes: rows, heads });
  rows.forEach((r, i) => {
    r.date = dates[i];
    // 이름과 금액이 한 행으로 보기에 너무 떨어져 있으면(사이의 금액·이름을 못 읽음) 다른 두 행이 섞인 것일 수 있다
    if (r.kind === 'toss' && r.cand.at.length > 1 && Math.abs(yOf(r.cand.at[0]) - yOf(r.cand.at[1])) > pitch * 0.45) {
      r.cand = { ...r.cand, odd: true, flags: [...r.cand.flags.filter((f) => f !== 'uncertain'), 'uncertain'] };
    }
  });
  const loose = layout.map((l, i) => ({ y: l.y * unit, text: lines[i], i })).filter((l) => !used.has(l.i) && LOOSE_RE.test(l.text));
  for (const l of got.lost) if (l.bare) loose.push({ y: yOf(l.at), text: l.text, i: l.at, bare: true });
  const others = got.candidates.filter((c) => !listed.includes(c)).flatMap((c) => c.at.map((i) => ({ text: lines[i], at: i })));
  const lost = [...got.lost, ...others].filter((l) => l.bare || MONEY_RE.test(l.text)).map((l) => ({ text: l.text, y: yOf(l.at), bare: !!l.bare }));
  const mixed = candidates.some((c) => !LIST_KINDS.includes(c.kind)) || listed.length < got.candidates.length;
  return { rows, heads, loose, lost, unparsed, candidates, mixed };
}

/** AI 가 돌려준 후보처럼 위치를 모르는 화면. 날짜는 행마다 적힌 날짜로 다룬다 */
export function screenFromCandidates(candidates, unparsed = []) {
  return {
    rows: candidates.map((c) => ({ ...rowOf(c, null), own: c.date || null })),
    heads: [],
    loose: [],
    lost: unparsed.filter((l) => MONEY_RE.test(l)).map((text) => ({ text, y: null })),
    unparsed,
    candidates,
    mixed: candidates.some((c) => !LIST_KINDS.includes(c.kind)),
  };
}

// ---------- 행 비교 ----------

/** 여러 번 읽은 한 줄 { y, obs } 의 대표 값. 가장 많이 나온 값, 이름은 나머지와 가장 비슷한 것 */
function most(values) {
  const n = new Map();
  for (const v of values) if (v) n.set(v, (n.get(v) || 0) + 1);
  const s = [...n].sort((a, b) => b[1] - a[1]);
  return { value: s.length ? s[0][0] : '', tie: s.length > 1 && s[0][1] === s[1][1] };
}

function represent(node) {
  const { obs } = node;
  const money = most(obs.map((o) => o.money));
  const own = most(obs.map((o) => o.own));
  const names = obs.map((o) => o.name).filter(Boolean);
  let name = '';
  let best = Infinity;
  for (const n of new Set(names)) {
    const d = names.reduce((s, m) => s + editDistance(n, m), 0);
    if (d < best) { best = d; name = n; }
  }
  node.money = money.value;
  node.time = most(obs.map((o) => o.time)).value;
  node.own = own.value || null;
  node.date = most(obs.map((o) => o.date)).value || null;
  node.name = name;
  const [first] = obs;
  node.kind = first.kind;
  node.type = first.type;
  node.inRow = obs.some((o) => o.inRow);
  const timed = obs.filter((o) => o.time);
  node.cancel = obs.some((o) => o.cancel) && obs.filter((o) => o.cancel).length * 2 >= timed.length;
  node.unsure = money.tie || own.tie || (!node.cancel && obs.some((o) => o.cancel));
  return node;
}

/**
 * 두 행이 같은 줄일 점수. 같은 줄일 수 없으면 null.
 * near = 영상에서 잰 스크롤 양으로 이미 같은 자리임을 안다(글자를 조금 잘못 읽었어도 같은 줄로 본다)
 */
function pairScore(a, b, near) {
  if (a.kind !== b.kind || (a.type === 'income') !== (b.type === 'income')) return null;
  const both = !!(a.time && b.time);
  if (a.cancel !== b.cancel && (a.kind === 'card_sms' || (both && !near))) return null; // 승인과 취소는 다른 줄
  const s = similarity(a.name, b.name);
  const money = a.money !== '' && a.money === b.money;
  const time = both && a.time === b.time;
  let v = null;
  let soft = false; // 한쪽이 글자를 잘못 읽은 것으로 보임
  if (money && time && (s >= 0.34 || near)) v = 3 + s;
  else if (money && time) { v = 0.5; soft = true; } // 이름이 전혀 다르다
  else if (money && !both) v = s >= SAME_NAME ? 1.5 + s / 2 : null;
  else if (both && s >= (money ? 0.8 : 0.7) && (money || time)) { v = 0.5; soft = true; }
  if (v == null) return null;
  // 날짜를 둘 다 아는데 다르면 다른 거래다. 자리를 아는 영상에서는 이어받은 날짜만 다른 경우를 봐준다(나중에 확인 필요로 둔다)
  const [da, db] = near ? [a.own, b.own] : [a.own || a.date, b.own || b.date];
  const clash = !!(da && db && da !== db);
  const dated = !!da && da === db;
  return {
    v: v + (dated ? 0.5 : 0), clash, dated, soft, strong: money && time && !soft && !clash, weak: money && !both && !clash, time: a.time, key: `${a.money}|${a.time}|${normalizeMerchant(a.name)}|${dated ? da : ''}`,
  };
}

// ---------- 줄 간격과 날짜 머리글 ----------

const between = (heads, a, b) => heads.filter((h) => h.y > a && h.y < b);

/** 여러 화면에서 읽은 머리글을 자리로 묶는다. 날짜가 반반으로 갈리면 모르는 것으로 둔다 */
function mergeHeads(heads) {
  const out = [];
  for (const h of [...heads].sort((a, b) => a.y - b.y)) {
    const last = out[out.length - 1];
    if (last && h.y - last.y < 40) last.all.push(h.date); else out.push({ y: h.y, all: [h.date] });
  }
  return out.map(({ y, all }) => { const m = most(all); return { y, date: m.tie ? null : m.value || null }; });
}

/**
 * 줄 간격 { pitch, headed(사이에 머리글이 있을 때의 간격, 모르면 0), limit(윗줄 날짜를 이어받는 최대 간격), heads }.
 * 빠진 줄이 있으면 간격이 두 배로 보이므로 가운데 값보다 작은 쪽을 쓴다
 */
function spacing(seg) {
  const { nodes } = seg;
  const heads = mergeHeads(seg.heads || []);
  const free = [];
  const over = [];
  for (let i = 1; i < nodes.length; i += 1) {
    if (nodes[i].y == null || nodes[i - 1].y == null) continue;
    (between(heads, nodes[i - 1].y, nodes[i].y).length ? over : free).push(nodes[i].y - nodes[i - 1].y);
  }
  const low = (d) => { const m = median(d); return quantile(d.filter((x) => x > m * 0.5), 0.3); }; // 같은 자리에 겹친 줄은 빼고
  const headed = low(over);
  const pitch = low(free) || headed;
  const strict = heads.length > 0 && !nodes.some((n) => n.inRow);
  const limit = strict ? Math.min(pitch * HEAD_LINK, headed ? headed * 0.93 : Infinity) : pitch * LINK;
  return { pitch, headed, limit, heads };
}

const pitchOf = (seg) => spacing(seg).pitch;

/** 근거가 충분한가 */
function enough(p) {
  const strong = p.pairs.filter((x) => x.strong);
  const weak = p.pairs.filter((x) => x.weak);
  const bad = p.conflicts + p.clashes;
  // 자리를 영상에서 쟀다. 그래도 빠른 스크롤은 잘못 잴 수 있으니 맞는 줄이 있어야 하고, 어긋난 줄이 있으면 서로 다른 거래로 그 두 배는 맞아야 한다
  if (p.near) return p.pairs.length > 0 && bad * 2 <= new Set(p.pairs.map((x) => x.key)).size;
  // 자리를 재지 못했다(사진, 끊긴 영상): 날짜가 다른 줄이 하나라도 있으면 다른 화면이다
  if (p.score <= 0 || p.clashes) return false;
  const n = new Set(strong.map((x) => x.key)).size;
  if (bad) return p.geo && n >= 4 && bad * 4 <= n;
  const dated = p.pairs.some((x) => x.dated);
  if (n >= 2 && p.misses <= n && (dated || new Set(strong.map((x) => x.time)).size >= 2)) return true;
  const all = new Set([...strong, ...weak].map((x) => x.key)).size;
  // 끝줄은 시각이 화면 밖일 수 있다: 시각까지 맞는 줄이 있고, 겹친 줄이 모두 같은 날짜·가게·금액이면 두 줄로도 충분하다
  if (p.geo && n && all >= 2 && !p.misses && p.pairs.every((x) => x.dated)) return true;
  return dated ? all >= 3 && p.misses <= 1 : all >= 5 && !p.misses; // 시각을 모르는 목록
}

/** 겹치는 구간의 날짜 머리글도 맞는지 본다 */
function compareHeads(a, b, off, tol, r) {
  const lo = Math.max(a.nodes[0].y, b.nodes[0].y + off);
  const hi = Math.min(a.nodes[a.nodes.length - 1].y, b.nodes[b.nodes.length - 1].y + off);
  const ha = between(a.heads, lo, hi);
  const hb = between(b.heads.map((h) => ({ ...h, y: h.y + off })), lo, hi);
  const mate = (h, list) => list.filter((x) => Math.abs(x.y - h.y) <= tol);
  for (const h of ha) {
    const m = mate(h, hb);
    if (!m.length) r.conflicts += 1;
    else if (m.some((x) => x.date && h.date && x.date !== h.date)) r.clashes += 1;
  }
  for (const h of hb) if (!mate(h, ha).length) r.conflicts += 1;
}

/** 위치로 맞추기: b 를 off 만큼 내리면 a 와 겹친다 */
function placeByPosition(a, b) {
  const pitch = Math.min(...[pitchOf(a), pitchOf(b)].filter((x) => x > 0), 200);
  const tol = pitch * TOL;
  const [aTop, aEnd, bTop, bEnd] = [a.nodes[0].y, a.nodes[a.nodes.length - 1].y, b.nodes[0].y, b.nodes[b.nodes.length - 1].y];
  const attempt = (off0, near) => {
    let off = off0;
    let r = null;
    for (let pass = 0; pass < 2; pass += 1) {
      r = { pairs: [], conflicts: 0, clashes: 0, misses: 0, score: 0, near, geo: true, off };
      const taken = new Set();
      for (const y of b.nodes) {
        const at = y.y + off;
        const here = a.nodes.filter((c) => !taken.has(c) && Math.abs(c.y - at) <= tol)
          .map((x) => ({ x, p: pairScore(x, y, near), d: Math.abs(x.y - at) }))
          .sort((m, n) => (n.p && !n.p.clash ? n.p.v : 0) - (m.p && !m.p.clash ? m.p.v : 0) || m.d - n.d);
        if (!here.length) {
          if (at > aTop - tol && at < aEnd + tol) r.misses += 1;
          continue;
        }
        const [{ x, p }] = here;
        if (!p) { r.conflicts += 1; continue; }
        if (p.clash) { r.clashes += 1; continue; }
        if (p.soft && !near) r.conflicts += 1; // 사진에서는 어긋난 줄로도 센다(다른 줄이 충분히 맞을 때만 합친다)
        taken.add(x);
        r.pairs.push({ a: x, b: y, ...p });
        r.score += p.v;
      }
      for (const x of a.nodes) if (!taken.has(x) && x.y > bTop + off - tol && x.y < bEnd + off + tol) r.misses += 1;
      if (!r.pairs.length) break;
      if (pass === 0) off = median(r.pairs.map((p) => p.a.y - p.b.y));
    }
    if (!near) compareHeads(a, b, r.off, tol, r);
    r.score -= (r.conflicts + r.clashes) * 2 + r.misses * 0.4;
    return r;
  };
  // 같은 흐름에서 잰 화면이면 자리를 이미 안다
  for (const [t, shift] of b.tracks) {
    if (!a.tracks.has(t)) continue;
    const r = attempt(a.tracks.get(t) - shift, true);
    if (Math.abs(r.off - (a.tracks.get(t) - shift)) < pitch * 0.5 && enough(r)) return r;
    break;
  }
  const tried = [];
  let best = null;
  let second = null;
  for (const y of b.nodes) {
    for (const x of a.nodes) {
      const p = pairScore(x, y, false);
      const off0 = x.y - y.y;
      if (!p || !(p.strong || p.weak) || tried.some((t) => Math.abs(t - off0) < tol / 4)) continue;
      tried.push(off0);
      const r = attempt(off0, false);
      if (!best || r.score > best.score) {
        if (best && Math.abs(best.off - r.off) > tol) second = best;
        best = r;
      } else if (Math.abs(best.off - r.off) > tol && (!second || r.score > second.score)) second = r;
    }
  }
  if (!best || !enough(best)) return null;
  // 비슷하게 잘 맞는 자리가 또 있으면(같은 결제가 되풀이되는 목록) 어느 쪽인지 알 수 없다
  return second && second.score > best.score * 0.8 && (enough(second) || best.pairs.filter((x) => x.strong).length < 2) ? null : best;
}

/** 순서로 맞추기: 한쪽의 끝과 다른 쪽의 시작이 겹치는 정렬. 사이의 빠진 줄은 줄마다 1점씩 깎는다 */
function placeByOrder(a, b) {
  const A = a.nodes;
  const B = b.nodes;
  const S = A.map(() => []);
  const sc = Array.from({ length: A.length + 1 }, () => new Array(B.length + 1).fill(0));
  const from = Array.from({ length: A.length + 1 }, () => new Array(B.length + 1).fill(''));
  for (let i = 1; i <= A.length; i += 1) {
    for (let j = 1; j <= B.length; j += 1) {
      let p = pairScore(A[i - 1], B[j - 1], false);
      if (p && (p.clash || p.soft)) p = null;
      S[i - 1][j - 1] = p;
      let v = sc[i - 1][j] - 1;
      let f = 'a';
      if (sc[i][j - 1] - 1 > v) { v = sc[i][j - 1] - 1; f = 'b'; }
      if (p && sc[i - 1][j - 1] + p.v >= v) { v = sc[i - 1][j - 1] + p.v; f = 'm'; }
      sc[i][j] = v;
      from[i][j] = f;
    }
  }
  let end = [A.length, B.length];
  for (let i = 0; i <= A.length; i += 1) if (sc[i][B.length] > sc[end[0]][end[1]]) end = [i, B.length];
  for (let j = 0; j <= B.length; j += 1) if (sc[A.length][j] > sc[end[0]][end[1]]) end = [A.length, j];
  const r = { score: sc[end[0]][end[1]], pairs: [], conflicts: 0, clashes: 0, misses: 0, geo: false };
  let [i, j] = end;
  const order = [...A.slice(i).map((x) => [x, null]), ...B.slice(j).map((y) => [null, y])].reverse();
  while (i > 0 && j > 0) {
    const f = from[i][j];
    if (f === 'm') {
      const p = S[i - 1][j - 1];
      r.pairs.push({ a: A[i - 1], b: B[j - 1], ...p });
      order.push([A[i - 1], B[j - 1]]);
      i -= 1; j -= 1;
    } else {
      r.misses += 1;
      if (f === 'a') { i -= 1; order.push([A[i], null]); } else { j -= 1; order.push([null, B[j]]); }
    }
  }
  while (i > 0) { i -= 1; order.push([A[i], null]); }
  while (j > 0) { j -= 1; order.push([null, B[j]]); }
  r.order = order.reverse();
  return r.pairs.length && enough(r) ? r : null;
}

const hasY = (seg) => seg.nodes.every((n) => n.y != null);

function joinSegments(a, b) {
  // 줄 간격이 다르면(글자 크기가 다른 폰) 자리로는 맞출 수 없다
  const [pa, pb] = [pitchOf(a), pitchOf(b)];
  const geo = hasY(a) && hasY(b) && (!pa || !pb || (a.tracks.size > 0 && b.tracks.size > 0) || Math.abs(pa - pb) < Math.min(pa, pb) * 0.08);
  const p = geo ? placeByPosition(a, b) : placeByOrder(a, b);
  if (!p) return null;
  const join = (x, y, yy) => represent({ y: yy, obs: [...x.obs, ...y.obs] });
  const merged = a.merged + b.merged + p.pairs.length;
  if (!p.geo) {
    // 두 화면의 자리를 맞출 수 없으니 이제부터는 순서만 쓴다. ordered: 다른 줄로 확실히 구분된 것은 아니다
    const nodes = p.order.map(([x, y]) => (x && y ? join(x, y, null) : { ...(x || y), y: null }));
    return { nodes, heads: [], tracks: new Map(), ordered: true, merged, screens: [...a.screens, ...b.screens] };
  }
  const { off } = p;
  const mate = new Map(p.pairs.map((x) => [x.b, x.a]));
  const got = new Map([...mate].map(([y, x]) => [x, y]));
  const nodes = a.nodes.map((x) => {
    const y = got.get(x);
    if (!y) return x;
    const [m, n] = [x.obs.length, y.obs.length];
    return join(x, y, (x.y * m + (y.y + off) * n) / (m + n));
  });
  for (const y of b.nodes) if (!mate.has(y)) nodes.push({ ...y, y: y.y + off });
  nodes.sort((x, y) => x.y - y.y);
  const seg = {
    nodes,
    heads: [...a.heads, ...b.heads.map((h) => ({ ...h, y: h.y + off }))],
    tracks: new Map([...[...b.tracks].map(([t, shift]) => [t, shift + off]), ...a.tracks]),
    merged,
    screens: [...a.screens, ...b.screens.map((s) => ({ ...s, off: s.off + off }))],
  };
  const dates = fillDates(seg); // 다른 화면의 머리글로 알게 된 날짜 → 다음 화면과 맞출 때 쓴다
  seg.nodes = nodes.map((n, i) => ({ ...n, date: dates[i] || n.date }));
  return seg;
}

/**
 * 화면들 → 이어진 목록들. screens: [{ rows, heads, loose, at?(영상에서 잰 자리), track? }]
 * 반환 [{ nodes, heads, merged(한 번만 넣은 겹친 줄 수), screens: [{ index, off }] }] — 겹침을 못 찾은 화면은 따로 남는다. rows 가 없는 화면은 빠진다.
 */
export function stitch(screens) {
  let segs = [];
  screens.forEach((sc, index) => {
    if (!sc.rows.length) return;
    const at = sc.at || 0;
    let seg = {
      nodes: sc.rows.map((r) => represent({ y: r.y == null ? null : r.y + at, obs: [{ ...r, screen: index }] })),
      heads: (sc.heads || []).map((h) => ({ ...h, y: h.y + at })),
      tracks: new Map(sc.track == null ? [] : [[sc.track, 0]]),
      merged: 0,
      screens: [{ index, off: at }],
    };
    const rest = [];
    for (const s of segs) { // 이 화면이 떨어져 있던 두 목록을 이어 줄 수도 있다
      const j = joinSegments(s, seg);
      if (j) seg = j;
      else rest.push(s);
    }
    segs = [...rest, seg];
  });
  return segs;
}

// ---------- 이어진 목록 → 후보 ----------

/** 목록에서 시각이 한 방향으로만 가는가: -1 최신순, 1 과거순, 0 모름 */
function timeOrder(nodes, dates) {
  let up = 0;
  let down = 0;
  for (let i = 1; i < nodes.length; i += 1) {
    const [a, b] = [nodes[i - 1], nodes[i]];
    if (!a.time || !b.time || !dates[i] || dates[i] !== dates[i - 1] || a.time === b.time) continue;
    if (b.time > a.time) up += 1; else down += 1;
  }
  const few = Math.max(1, (up + down) * 0.1);
  if (down >= 5 && up <= few) return -1;
  return up >= 5 && down <= few ? 1 : 0;
}

/**
 * 날짜 채우기: 날짜는 그날 첫 줄이나 그 위 머리글에만 있다. 바로 윗줄에서만 이어받고, 사이에 줄이나 머리글이 빠졌으면 비운다.
 * 시각이 최신순으로 가다가 거꾸로 뛰면 날짜 줄을 놓친 것이므로 그 아래도 비운다.
 */
function fillDates(seg) {
  const { nodes } = seg;
  if (!hasY(seg)) return nodes.map((n) => n.own || n.date);
  const { pitch, limit, heads } = spacing(seg);
  const fixed = []; // 날짜가 바로 적혀 있는 줄
  const out = [];
  let cur = null;
  nodes.forEach((n, i) => {
    const prev = nodes[i - 1];
    fixed.push(true);
    if (n.kind === 'card_sms') { out.push(n.own); return; }
    const head = between(heads, prev ? prev.y : -Infinity, n.y).pop();
    if (n.inRow && n.own) cur = n.own;
    else if (head) cur = !pitch || n.y - head.y <= pitch * LINK ? head.date : null;
    else {
      fixed[i] = false;
      if (!prev || n.y - prev.y > limit) cur = null;
    }
    out.push(cur);
    if (prev && n.y - prev.y < pitch * 0.5 && out[i - 1] !== cur) cur = null; // 같은 자리에서 날짜가 갈렸다
  });
  const dir = timeOrder(nodes, out);
  if (dir) {
    let last = ''; // 그날 앞줄들에서 마지막으로 읽은 시각
    nodes.forEach((n, i) => {
      if (fixed[i]) { last = n.time; return; }
      if (!out[i - 1]) out[i] = null;
      else if (last && n.time && last !== n.time && (n.time > last ? 1 : -1) !== dir) out[i] = null;
      if (n.time) last = n.time;
    });
  }
  return out;
}

/** 앞뒤 날짜와 순서가 어긋난 날짜(잘못 읽은 날짜일 수 있음) */
function oddDates(nodes) {
  const own = nodes.filter((n) => n.own);
  let up = 0;
  let down = 0;
  for (let i = 1; i < own.length; i += 1) { if (own[i].own > own[i - 1].own) up += 1; if (own[i].own < own[i - 1].own) down += 1; }
  const s = down >= up ? 1 : -1;
  const odd = new Set();
  const later = (a, b) => (a.own > b.own ? s : a.own < b.own ? -s : 0); // 위에 있는 줄이 더 최신이면 1
  for (let i = 1; i + 1 < own.length; i += 1) {
    if (later(own[i - 1], own[i + 1]) >= 0 && (later(own[i - 1], own[i]) < 0 || later(own[i], own[i + 1]) < 0)) odd.add(own[i].own);
  }
  return odd;
}

/** 이름만 남은 줄이 목록의 행 자리에 있는가: 찾은 행과 겹치지 않고, 목록에 바로 이어지고, 맨 위 날짜 머리글보다 아래(화면 제목이 아님) */
function nextTo(seg, y, { pitch, heads }) {
  const near = Math.min(...seg.nodes.map((n) => Math.abs(n.y - y)));
  return near > pitch * 0.5 && near < pitch * LINK && !(y < seg.nodes[0].y && between(heads, y, seg.nodes[0].y).length);
}

/**
 * 사이에 줄이 빠졌을 수 있는 자리 [{ i(위 줄 번호, 맨 위는 -1), y, sure }]. sure = 못 읽은 조각 글자가 실제로 보였다.
 * 목록의 맨 위·맨 아래 밖은 화면 안에 온전히 보인 시각 글자가 있을 때만 본다(height = 화면 높이를 아는 경우).
 */
export function findGaps(seg, screens) {
  if (!hasY(seg)) return [];
  const sp = spacing(seg);
  const { pitch, headed, limit, heads } = sp;
  const wide = pitch * (LINK - 1);
  const loose = seg.screens.flatMap((s) => screens[s.index].loose.map((l) => ({ ...l, y: l.y + s.off })));
  const out = [];
  for (let i = 0; i + 1 < seg.nodes.length; i += 1) {
    const [a, b] = [seg.nodes[i], seg.nodes[i + 1]];
    // 사이에 날짜 머리글이 있으면 그만큼 더 벌어지는 것이 보통이다
    const usual = between(heads, a.y, b.y).length ? Math.min(headed, pitch * 2.2) + wide : Math.min(limit, pitch * LINK);
    if (b.y - a.y <= usual) continue;
    out.push({ i, y: (a.y + b.y) / 2, sure: loose.some((l) => l.y > a.y + pitch * 0.5 && l.y < b.y - pitch * 0.25) });
  }
  const [first, last] = [seg.nodes[0], seg.nodes[seg.nodes.length - 1]];
  for (const s of seg.screens) {
    const { loose: rest, height } = screens[s.index];
    for (const l of height && pitch ? rest : []) {
      if (l.bare ? !nextTo(seg, l.y + s.off, sp) : !/\d{1,2}:\d{2}/.test(l.text)) continue;
      if (l.y < pitch * 0.6 || height - l.y < pitch * 0.4) continue;
      const y = l.y + s.off;
      if (y < first.y - pitch * 0.4 && !out.some((g) => g.i < 0)) out.unshift({ i: -1, y, sure: true });
      if (y > last.y + pitch * 0.6 && !out.some((g) => g.i === seg.nodes.length - 1)) out.push({ i: seg.nodes.length - 1, y, sure: true });
    }
  }
  return out;
}

const INNER = ['at', 'inRow', 'odd', 'list']; // 후보에 남기지 않는 내부 값

/** 이어진 목록 → 후보(위에서 아래 순서). list 가 같은 후보끼리는 이미 다른 줄로 구분된 것이다(review.js 중복 의심에서 서로 비교하지 않음) */
export function toCandidates(seg, list) {
  const { nodes } = seg;
  const pitch = pitchOf(seg);
  const dates = fillDates(seg);
  const odd = oddDates(nodes);
  return nodes.map((n, i) => {
    const same = n.obs.filter((o) => o.money === n.money);
    const src = (same.find((o) => o.name === n.name && o.time === n.time) || same[0]).cand;
    const date = dates[i];
    const near = [nodes[i - 1], nodes[i + 1]].some((m) => m && m.y != null && n.y != null && Math.abs(m.y - n.y) < pitch * 0.5);
    const flags = src.flags.filter((f) => f !== 'uncertain' && f !== 'cancel');
    if (n.cancel) flags.push('cancel');
    const parsedOdd = n.obs.every((o) => o.cand.odd || (o.cand.flags.includes('uncertain') && o.cand.date && o.money && o.name)); // 날짜 말고 다른 이유로 애매한 줄
    const dated = n.obs.filter((o) => o.date);
    const split = dated.length > 0 && dated.filter((o) => o.date !== date).length * 2 >= dated.length; // 화면마다 날짜가 다르다
    if (split || !date || !n.name || (src.amount == null && !flags.includes('foreign')) || n.unsure || near || odd.has(date) || parsedOdd) flags.push('uncertain');
    const c = { ...src, date, merchant: n.name, flags };
    for (const k of INNER) delete c[k];
    if (list && !seg.ordered) c.list = list;
    return c;
  });
}

/** 못 읽은 줄이 이 거래인가: 금액이 같고, 이름이 적혀 있으면 이름도 비슷해야 한다 (자리는 부르는 쪽에서 본다) */
function sameLine(node, text) {
  const m = MONEY_RE.exec(text);
  if (node.money !== m[1].replace(/,/g, '')) return false;
  const name = text.replace(m[0], ' ').replace(/^\d{1,2}\.\s*\d{1,2}\.?\s/, ' ').replace(/[\s원+\-·|>›〉]+/g, ' ').trim();
  return !/[가-힣A-Za-z]/.test(name) || similarity(node.name, name) >= SAME_NAME;
}

/**
 * 이어진 화면들의 '인식 못 한 줄'. 이미 찾은 거래와 이름·금액·자리가 모두 같은 줄, 겹친 화면에서 되풀이된 같은 줄만 뺀다.
 * 자리를 모르면 빼지 않는다(거래가 조용히 사라지는 것보다 한 줄 더 보이는 편이 낫다)
 */
export function mergeUnparsed(screens, segs) {
  const out = [];
  const tol = segs.map((s) => (hasY(s) && pitchOf(s) * 0.5) || 40);
  screens.forEach((sc, index) => {
    let home = segs.findIndex((s) => s.screens.some((x) => x.index === index));
    let off = null;
    if (home >= 0) off = hasY(segs[home]) ? segs[home].screens.find((x) => x.index === index).off : null;
    else if (sc.track != null) { // 거래가 하나도 없던 화면도 같은 흐름이면 자리를 안다
      home = segs.findIndex((s) => s.tracks.has(sc.track));
      if (home >= 0) off = sc.at + segs[home].tracks.get(sc.track);
    }
    for (const l of sc.lost) {
      const y = off == null || l.y == null ? null : l.y + off;
      if (l.bare && (y == null || !nextTo(segs[home], y, spacing(segs[home])))) continue;
      if (y != null && !l.bare && segs[home].nodes.some((n) => Math.abs(n.y - y) <= tol[home] && sameLine(n, l.text))) continue;
      if (y != null && out.some((o) => o.home === home && o.y != null && Math.abs(o.y - y) <= tol[home] && o.text === l.text)) continue;
      out.push({ text: l.text, y, home });
    }
  });
  return out.map((o) => o.text);
}

/**
 * 이어 붙이지 못한 묶음끼리: 같은 줄일 수도 있는데 날짜를 몰라 가리지 못한 줄은 지우지 않고 '중복 의심' 으로 남긴다.
 * (날짜를 아는 줄은 검토 화면의 중복 의심 판정이 본다)
 */
export function flagOverlaps(groups) {
  const before = [];
  return groups.map((g) => {
    const out = g.map((c) => {
      const same = (p) => {
        if (p.kind !== c.kind || p.amount !== c.amount || (p.date && c.date)) return false;
        if (p.time && c.time && p.time !== c.time) return false;
        return similarity(p.merchant, c.merchant) >= SAME_NAME;
      };
      const hit = c.amount != null && !c.flags.includes('duplicate') && !c.flags.includes('cancel') && before.some(same);
      return hit ? { ...c, flags: [...c.flags, 'duplicate'] } : c;
    });
    before.push(...g);
    return out;
  });
}

/**
 * 사진 여러 장의 결과를 합친다. 겹치는 화면만 이어 붙이고, 나머지 사진은 고른 순서 그대로 둔다.
 * photos: [screenFromBoxes 나 screenFromCandidates 의 결과] → { candidates, unparsed, joined(이어 붙인 사진 수), merged(한 번만 넣은 겹친 줄 수) }
 */
export function stitchPhotos(photos) {
  const segs = stitch(photos.map((p) => (p.mixed ? { ...p, rows: [] } : p)));
  const joined = segs.filter((s) => s.screens.length > 1);
  const owner = new Map();
  for (const s of joined) {
    s.first = Math.min(...s.screens.map((x) => x.index));
    for (const x of s.screens) owner.set(x.index, s);
  }
  const groups = [];
  const unparsed = [];
  photos.forEach((p, i) => {
    const s = owner.get(i);
    if (!s) { groups.push(p.candidates); unparsed.push(...p.unparsed); return; }
    if (s.first !== i) return;
    const got = toCandidates(s, `p${i}`);
    groups.push(got);
    const at = [...s.screens].sort((x, y) => x.index - y.index);
    unparsed.push(...mergeUnparsed(at.map((x) => photos[x.index]), [{ ...s, screens: at.map((x, k) => ({ ...x, index: k })) }]));
  });
  const sum = (f) => joined.reduce((n, s) => n + f(s), 0);
  return { candidates: flagOverlaps(groups).flat(), unparsed, joined: sum((s) => s.screens.length), merged: sum((s) => s.merged) };
}

/**
 * 끊긴 목록들을 화면 순서(위 → 아래)로 놓는다. 날짜를 알면 최신순, 모르면 영상에서 지나간 순서(up = 위로 올라간 영상이면 거꾸로)
 */
export function sortSegments(segs, up = false) {
  const newest = (s) => s.nodes.map((n) => n.own || '').sort().pop();
  const first = (s) => Math.min(...s.screens.map((x) => x.index));
  const byTime = [...segs].sort((a, b) => (up ? first(b) - first(a) : first(a) - first(b)));
  const known = byTime.filter(newest).sort((a, b) => (newest(a) < newest(b) ? 1 : newest(a) > newest(b) ? -1 : 0));
  let i = 0;
  return byTime.map((s) => { if (!newest(s)) return s; i += 1; return known[i - 1]; });
}
