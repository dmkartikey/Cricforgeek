// Finding the right player in real footage. Match and broadcast video has the bowler, batter, keeper, both
// umpires and fielders in view, and the camera cuts between angles. Picking "the biggest person" follows the
// umpire. Instead every person is followed through the clip as a tracklet (broken at camera cuts), each
// tracklet is scored for how much its movement looks like a bowling action or a batting stroke, and the best
// one is chosen. A player the user marks still wins over the score.
import { armCycles, slowMotion, type Delivery } from './action.ts';
import type { Cand, Pick } from './select.ts';

export type Tracklet = { id: number; idx: number[]; c: Cand[]; score: number; why: string };

/** Deliveries in a tracklet by the arm signature (see action.ts), as positions in `tr.idx`, and the slow-motion factor. */
export function deliveriesOf(tr: Tracklet, t: number[]): { d: Delivery[]; slow: number } {
  const n = tr.c.length;
  if (n < 8) return { d: [], slow: 1 };
  const y = (c: Cand, j: number) => (vis(c, j) > 0.4 ? py(c, j) : NaN);
  // Height around each moment: a bowler running to or from the camera grows or shrinks several times over.
  const len = tr.c.map((c) => {
    const a = Math.max(y(c, LANK) || -1, y(c, RANK) || -1), sh = (py(c, LSH) + py(c, RSH)) / 2;
    return a > sh ? (a - sh) / 0.78 : NaN;
  });
  const all = len.filter(Number.isFinite).sort((a, b) => a - b);
  if (all.length < 5) return { d: [], slow: 1 };
  const H = len.map((_, i) => {
    const w = len.slice(Math.max(0, i - 20), i + 21).filter(Number.isFinite).sort((a, b) => a - b);
    return w.length ? w[Math.floor(w.length * 0.8)] : all[Math.floor(all.length * 0.8)];
  });
  const up = (wr: number) => tr.c.map((c, i) => (y(c, NOSE) - y(c, wr)) / H[i]);
  const T = tr.idx.map((i) => t[i]), l = up(LWR), r = up(RWR);
  // Try it as slow motion first (smoothed); in real time the arm is overhead for two or three frames only.
  const d = armCycles(l, r, T, true), slow = slowMotion(d);
  if (slow > 1) return { d, slow };
  // Smoothing can lose an action when one arm flickers; the plain pass still shows how slow the video is.
  const plain = armCycles(l, r, T);
  return { d: plain, slow: slowMotion(plain) };
}

const NOSE = 0, LSH = 11, RSH = 12, LEL = 13, REL = 14, LWR = 15, RWR = 16, LHIP = 23, RHIP = 24, LANK = 27, RANK = 28;
const vis = (c: Cand, j: number) => c.img[j * 3 + 2];
const px = (c: Cand, j: number) => c.img[j * 3];
const py = (c: Cand, j: number) => c.img[j * 3 + 1];

/** Same person found twice (overlapping boxes): keep the clearer one. */
function dedupe(cs: Cand[], aspect: number): Cand[] {
  const out: Cand[] = [];
  for (const c of [...cs].sort((a, b) => b.vis - a.vis)) {
    if (out.some((o) => Math.hypot((o.x - c.x) * aspect, o.y - c.y) < 0.25 * Math.max(o.size, c.size, 0.02))) continue;
    out.push(c);
  }
  return out;
}

/**
 * Links people frame to frame by position and size. A person may vanish for up to `maxGap` seconds
 * (blocked by another player) and be picked up again. Nothing links across a camera cut.
 * `aspect` is frame width / height, so distances are measured in frame heights both ways.
 */
export function buildTracklets(cands: Cand[][], t: number[], aspect: number, cuts: number[] = [], maxGap = 0.3): Tracklet[] {
  const cutSet = new Set(cuts);
  const done: Tracklet[] = [];
  let live: Tracklet[] = [];
  let id = 0;
  for (let i = 0; i < cands.length; i++) {
    if (cutSet.has(i)) { done.push(...live); live = []; }
    live = live.filter((tr) => {
      const keep = t[i] - t[tr.idx[tr.idx.length - 1]] <= maxGap;
      if (!keep) done.push(tr);
      return keep;
    });
    const cs = dedupe(cands[i], aspect);
    const pairs: { a: number; b: number; d: number }[] = [];
    live.forEach((tr, a) => {
      const last = tr.c[tr.c.length - 1];
      const dt = Math.max(1, Math.round((t[i] - t[tr.idx[tr.idx.length - 1]]) * 25));
      cs.forEach((c, b) => {
        const s = Math.max(last.size, c.size, 0.02);
        const d = Math.hypot((c.x - last.x) * aspect, c.y - last.y) / s + Math.abs(Math.log(Math.max(c.size, 1e-3) / Math.max(last.size, 1e-3)));
        // A runner covers about a third of their height per frame at 25 fps; allow more after a gap.
        if (d < 0.6 + 0.25 * dt) pairs.push({ a, b, d });
      });
    });
    pairs.sort((p, q) => p.d - q.d);
    const usedA = new Set<number>(), usedB = new Set<number>();
    for (const p of pairs) {
      if (usedA.has(p.a) || usedB.has(p.b)) continue;
      usedA.add(p.a); usedB.add(p.b);
      live[p.a].idx.push(i); live[p.a].c.push(cs[p.b]);
    }
    cs.forEach((c, b) => { if (!usedB.has(b)) live.push({ id: id++, idx: [i], c: [c], score: 0, why: '' }); });
  }
  done.push(...live);
  return done.sort((a, b) => a.idx[0] - b.idx[0]);
}

/** Height of the person in pixels: shoulder to ankle is about 0.78 of standing height. */
function statureOf(tr: Tracklet): number {
  const v: number[] = [];
  for (const c of tr.c) {
    const sh = [LSH, RSH].filter((j) => vis(c, j) > 0.5), an = [LANK, RANK].filter((j) => vis(c, j) > 0.5);
    if (!sh.length || !an.length) continue;
    const sy = sh.reduce((s, j) => s + py(c, j), 0) / sh.length, sx = sh.reduce((s, j) => s + px(c, j), 0) / sh.length;
    const ay = an.reduce((s, j) => s + py(c, j), 0) / an.length, ax = an.reduce((s, j) => s + px(c, j), 0) / an.length;
    v.push(Math.hypot(ay - sy, ax - sx) / 0.78);
  }
  v.sort((a, b) => a - b);
  // Upper part of the range: the body is shortest on screen when bent or leaning, never longer.
  return v.length ? v[Math.floor(v.length * 0.8)] : NaN;
}

const med3 = (a: number[]) => a.map((_, i) => {
  const w = a.slice(Math.max(0, i - 1), i + 2).filter(Number.isFinite).sort((p, q) => p - q);
  return w.length ? w[w.length >> 1] : NaN;
});

function wristSeries(tr: Tracklet, t: number[], H: number, wr: number, sh: number, el: number) {
  const n = tr.c.length;
  const sp: number[] = new Array(n).fill(NaN), up: number[] = new Array(n).fill(NaN), straight: number[] = new Array(n).fill(NaN);
  for (let k = 0; k < n; k++) {
    const c = tr.c[k];
    if (vis(c, wr) > 0.4 && vis(c, NOSE) > 0.3) up[k] = (py(c, NOSE) - py(c, wr)) / H;
    if (vis(c, wr) > 0.4 && vis(c, sh) > 0.4 && vis(c, el) > 0.4) {
      const ux = px(c, sh) - px(c, el), uy = py(c, sh) - py(c, el), vx = px(c, wr) - px(c, el), vy = py(c, wr) - py(c, el);
      straight[k] = (Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1)))) * 180) / Math.PI;
    }
    if (k > 0) {
      const p = tr.c[k - 1], dt = t[tr.idx[k]] - t[tr.idx[k - 1]];
      if (vis(c, wr) > 0.4 && vis(p, wr) > 0.4 && dt > 0 && dt < 0.1) sp[k] = Math.hypot(px(c, wr) - px(p, wr), py(c, wr) - py(p, wr)) / H / dt;
    }
  }
  return { sp: med3(sp), up, straight };
}

/**
 * How much a tracklet looks like a bowler: the arm swings over the top, near straight, well above the head,
 * at speed. A fielder's throw is lower and bent, an umpire's signal is slow, a batter's hands stay low.
 */
export function bowlScore(tr: Tracklet, t: number[]): { score: number; why: string } {
  const H = statureOf(tr);
  if (!Number.isFinite(H) || tr.c.length < 8) return { score: 0, why: 'too short or no full body' };
  const { d, slow } = deliveriesOf(tr, t);
  if (d.length) return { score: 8 + 6 * Math.max(...d.map((x) => x.score)), why: `${d.length} bowling action${d.length > 1 ? 's' : ''}${slow > 1 ? `, filmed ${slow}× slow motion` : ''}` };
  let best = 0, bestWhy = 'no arm over the top';
  for (const [wr, sh, el] of [[LWR, LSH, LEL], [RWR, RSH, REL]]) {
    const { sp, up, straight } = wristSeries(tr, t, H, wr, sh, el);
    for (let k = 0; k < sp.length; k++) {
      // Look a few frames either side: release is a blur, and the highest point and fastest point differ.
      let hi = -Infinity, fast = 0, str = 0;
      for (let q = Math.max(0, k - 2); q <= Math.min(sp.length - 1, k + 2); q++) {
        if (Number.isFinite(up[q])) hi = Math.max(hi, up[q]);
        if (Number.isFinite(sp[q])) fast = Math.max(fast, sp[q]);
        if (Number.isFinite(straight[q])) str = Math.max(str, straight[q]);
      }
      if (!(hi > 0.12)) continue;
      const s = Math.min(fast, 12) * Math.min(1, hi / 0.3) * (str > 140 ? 1 : str > 110 ? 0.6 : 0.3);
      if (s > best) { best = s; bestWhy = `arm ${Math.round(hi * 100)}% of height above the head, ${fast.toFixed(1)} heights/s, elbow ${Math.round(str)}°`; }
    }
  }
  return { score: best, why: bestWhy };
}

/**
 * How much a tracklet looks like a batter: both hands together on the handle, and at some point sweeping a
 * long way past the hips while still together. A wicketkeeper's or fielder's clasped hands stay put, and a
 * runner's hands are apart. Travel is measured over 0.4 s of smoothed positions, not as peak speed, which is
 * mostly jitter for a small player.
 */
export function batScore(tr: Tracklet, t: number[]): { score: number; why: string } {
  const H = statureOf(tr);
  if (!Number.isFinite(H) || tr.c.length < 8) return { score: 0, why: 'too short or no full body' };
  let seen = 0;
  const x: number[] = [], y: number[] = [], near: boolean[] = [], held: number[] = [];
  for (const c of tr.c) {
    const ok = vis(c, LWR) > 0.4 && vis(c, RWR) > 0.4;
    const gap = ok ? Math.hypot(px(c, LWR) - px(c, RWR), py(c, LWR) - py(c, RWR)) / H : NaN;
    if (ok) seen++;
    held.push(ok ? (gap < 0.12 ? 1 : 0) : NaN);
    near.push(gap < 0.2);
    x.push(ok ? ((px(c, LWR) + px(c, RWR)) / 2 - (px(c, LHIP) + px(c, RHIP)) / 2) / H : NaN);
    y.push(ok ? ((py(c, LWR) + py(c, RWR)) / 2 - (py(c, LHIP) + py(c, RHIP)) / 2) / H : NaN);
  }
  if (seen < 8) return { score: 0, why: 'hands not seen' };
  const X = med3(med3(x)), Y = med3(med3(y));
  let sweep = 0, frac = 0, best = 0;
  for (let i = 0, j = 0; i < tr.idx.length; i++) {
    while (j + 1 < tr.idx.length && t[tr.idx[j + 1]] - t[tr.idx[i]] <= 0.4) j++;
    let far = 0;
    for (let q = i + 1; q <= j; q++) if (near[i] && near[q]) far = Math.max(far, Math.hypot(X[q] - X[i], Y[q] - Y[i]) || 0);
    if (far / 0.45 <= best) continue; // cannot beat the best even with the hands always together
    // Together around this moment, not over the whole clip: after the shot a batter runs or walks with the
    // bat in one hand, while a wicketkeeper's hands stay clasped throughout.
    let n = 0, sum = 0;
    for (let q = i; q >= 0 && t[tr.idx[i]] - t[tr.idx[q]] <= 1; q--) if (held[q] >= 0) { n++; sum += held[q]; }
    for (let q = i + 1; q < held.length && t[tr.idx[q]] - t[tr.idx[i]] <= 0.6; q++) if (held[q] >= 0) { n++; sum += held[q]; }
    const f = n ? sum / n : 0, v = Math.sqrt(f) * Math.min(1, far / 0.45);
    if (v > best) { best = v; sweep = far; frac = f; }
  }
  return { score: 10 * best, why: `hands together ${Math.round(frac * 100)}% of the time around the swing, sweeping ${Math.round(sweep * 100)}% of height` };
}

/** Scores every tracklet for the role. Between likely batters the nearer, bigger one is the subject of the video. */
function rate(trs: Tracklet[], t: number[], role: 'bowl' | 'bat') {
  for (const tr of trs) ({ score: tr.score, why: tr.why } = (role === 'bowl' ? bowlScore : batScore)(tr, t));
  if (role !== 'bat') return;
  const size = (tr: Tracklet) => { const v = tr.c.map((c) => c.size).sort((a, b) => a - b); return v[v.length >> 1]; };
  const big = Math.max(0.01, ...trs.filter((tr) => tr.score > 3).map(size));
  for (const tr of trs) tr.score *= Math.min(1, Math.sqrt(size(tr) / big));
}

/** Chooses the player for the role, or follows the one the user marked. Returns frames for that tracklet only. */
export function chooseByRole(cands: Cand[][], t: number[], aspect: number, role: 'bowl' | 'bat', cuts: number[] = [], pick?: Pick) {
  const trs = buildTracklets(cands, t, aspect, cuts);
  rate(trs, t, role);
  let best: Tracklet | undefined;
  if (pick) {
    let bd = Infinity;
    for (const tr of trs) tr.idx.forEach((i, k) => {
      const d = Math.abs(t[i] - pick.t) * 2 + Math.hypot(tr.c[k].x - pick.x, tr.c[k].y - pick.y);
      if (d < bd) { bd = d; best = tr; }
    });
  } else {
    best = trs.reduce<Tracklet | undefined>((a, b) => (!a || b.score > a.score ? b : a), undefined);
  }
  const chosen: (Cand | null)[] = new Array(cands.length).fill(null);
  if (best) best.idx.forEach((i, k) => { chosen[i] = best!.c[k]; });
  let crowded = 0, seen = 0;
  for (const c of cands) { if (c.length) seen++; if (c.length > 1) crowded++; }
  return { chosen, crowd: seen ? crowded / seen : 0, tracklets: trs, best };
}

/**
 * Every tracklet that looks like the role, for clips with more than one delivery or shot: camera cuts
 * between balls, or a net session where bowlers take turns. A tracklet counts when its score is at least
 * `minScore` and 40% of the best; of tracklets that overlap in time by more than half, only the best is kept
 * (one bowler bowls at a time; the batter beats the keeper standing behind).
 */
export function chooseAllByRole(cands: Cand[][], t: number[], aspect: number, role: 'bowl' | 'bat', cuts: number[] = []) {
  const trs = buildTracklets(cands, t, aspect, cuts);
  rate(trs, t, role);
  const minScore = role === 'bowl' ? 4 : 2.5;
  const top = Math.max(0, ...trs.map((tr) => tr.score));
  const ok = trs.filter((tr) => tr.score >= minScore && tr.score >= 0.4 * top).sort((a, b) => b.score - a.score);
  const kept: Tracklet[] = [];
  const span = (tr: Tracklet) => [t[tr.idx[0]], t[tr.idx[tr.idx.length - 1]]];
  for (const tr of ok) {
    const [a0, a1] = span(tr);
    const clash = kept.some((k) => {
      const [b0, b1] = span(k);
      const ov = Math.min(a1, b1) - Math.max(a0, b0);
      return ov > 0.5 * Math.min(a1 - a0, b1 - b0);
    });
    if (!clash) kept.push(tr);
  }
  return { tracklets: trs, chosen: kept.sort((a, b) => a.idx[0] - b.idx[0]) };
}
