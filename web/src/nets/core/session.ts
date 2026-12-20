// From "everyone the pose model saw in every frame" to one clean track per stretch of play. Used by the
// website and by the accuracy checks, so both measure the same thing.
//   1. drop repeated frames, 2. find camera cuts, 3. choose the player(s) in the asked-for role,
//   4. put each stretch on an even time grid with the camera's movement alongside.
import type { Cand, Pick } from './select.ts';
import { chooseAllByRole, chooseByRole, deliveriesOf, type Tracklet } from './tracklets.ts';
import type { RawFrame, RawTrack, Role } from './types.ts';

/** One decoded frame: time, people found, camera offset since the start (px), change from the previous frame (0–255). */
export type Seen = { t: number; c: Cand[]; cam: [number, number]; cut: number };
export type Segment = { track: RawTrack; /** For each grid frame, the index of the decoded frame it came from. */ src: number[]; score: number; why: string };

const quantile = (v: number[], q: number) => { const a = v.filter(Number.isFinite).sort((x, y) => x - y); return a.length ? a[Math.min(a.length - 1, Math.floor(q * a.length))] : NaN; };

/**
 * Frames that only repeat the one before (25 fps video padded to 30 does this every sixth frame). A fixed
 * limit does not work: with the camera on a tripod and the batter waiting, genuine frames change very little.
 * A repeat is far quieter than the frames around it, whatever their level.
 */
export function repeats(cut: number[], near = 7): boolean[] {
  return cut.map((v, i) => {
    if (i === 0) return false;
    if (v === 0) return true;
    const around = cut.slice(Math.max(1, i - near), i + near + 1);
    return v < 0.3 && v < 0.15 * quantile(around, 0.75);
  });
}

/** Camera cuts: the picture changes far more than it usually does in this clip. */
export function cameraCuts(cut: number[]): number[] {
  const typical = quantile(cut.filter((v) => v > 0), 0.5) || 0;
  return cut.flatMap((v, i) => (i > 0 && v > Math.max(15, 4 * typical) ? [i] : []));
}

/**
 * Edit points inside one person's stretch: the waiting time between balls was trimmed out, so the player
 * jumps to a new position in one frame while the camera and background stay the same. The picture changes
 * several times more than in the frames around it and the whole body moves, not just the hands. Without this
 * the jump looks like the fastest swing of the session. Returns positions in `tr.idx` that start a new piece.
 */
export function editPoints(tr: Tracklet, seen: Seen[], h: number): number[] {
  const n = tr.idx.length;
  // Body movement per frame in body heights, against the background, so a camera jerk is not a player jump.
  const body = new Array<number>(n).fill(NaN);
  for (let k = 1; k < n; k++) {
    const i = tr.idx[k];
    if (i !== tr.idx[k - 1] + 1) continue;
    const a = tr.c[k - 1].img, b = tr.c[k].img, H = Math.max(tr.c[k].size, 0.02) * h;
    const cx = seen[i].cam[0] - seen[i - 1].cam[0], cy = seen[i].cam[1] - seen[i - 1].cam[1];
    const moved = BODY.filter((j) => a[j * 3 + 2] > 0.5 && b[j * 3 + 2] > 0.5).map((j) => Math.hypot(b[j * 3] - a[j * 3] - cx, b[j * 3 + 1] - a[j * 3 + 1] - cy) / H);
    if (moved.length >= 4) body[k] = quantile(moved, 0.5);
  }
  const out: number[] = [];
  for (let k = 1; k < n; k++) {
    if (!(body[k] > 0.015)) continue;
    const i = tr.idx[k];
    const cuts: number[] = [], bodies: number[] = [];
    for (let j = Math.max(1, i - 7); j <= Math.min(seen.length - 1, i + 7); j++) if (j !== i) cuts.push(seen[j].cut);
    for (let q = Math.max(1, k - 7); q <= Math.min(n - 1, k + 7); q++) if (q !== k) bodies.push(body[q]);
    const jump = seen[i].cut / (quantile(cuts, 0.75) || 1), lurch = body[k] / Math.max(quantile(bodies, 0.75) || 0, 0.004);
    if (jump >= 2 && lurch >= 1.5 && jump * lurch >= 5) out.push(k);
  }
  return out;
}
// Head, shoulders, hips, knees, ankles: everything but the arms.
const BODY = [0, 11, 12, 23, 24, 25, 26, 27, 28];

/** The tracklet cut at its edit points; pieces under a quarter of a second are dropped. */
function pieces(tr: Tracklet, t: number[], at: number[]): Tracklet[] {
  const edges = [0, ...at, tr.idx.length];
  return edges.slice(1).flatMap((e, q) => {
    const a = edges[q], idx = tr.idx.slice(a, e);
    return idx.length >= 8 && t[idx[idx.length - 1]] - t[idx[0]] >= 0.25 ? [{ ...tr, idx, c: tr.c.slice(a, e) }] : [];
  });
}

export function segments(seen: Seen[], o: { w: number; h: number; role: Role; pick?: Pick; /** Slow-motion factor if known; otherwise estimated for bowling. */ slow?: number; /** Video time of t = 0, and real seconds per second of video before slow motion. */ start?: number; timeScale?: number }): { segs: Segment[]; cuts: number[]; repeated: number; crowd: number } {
  const rep = repeats(seen.map((s) => s.cut));
  const orig = seen.flatMap((_, i) => (rep[i] ? [] : [i]));
  const kept = orig.map((i) => seen[i]);
  const cuts = cameraCuts(kept.map((s) => s.cut));
  const cands = kept.map((s) => s.c), t = kept.map((s) => s.t);
  const aspect = o.w / o.h;
  let chosen: Tracklet[];
  if (o.pick) { const b = chooseByRole(cands, t, aspect, o.role, cuts, o.pick).best; chosen = b ? [b] : []; }
  else chosen = chooseAllByRole(cands, t, aspect, o.role, cuts).chosen;
  let withPeople = 0, crowded = 0;
  for (const c of cands) { if (c.length) withPeople++; if (c.length > 1) crowded++; }
  const crowd = withPeople ? crowded / withPeople : 0;
  const segs = chosen.flatMap((tr) => pieces(tr, t, editPoints(tr, kept, o.h))).map((tr) => {
    const found = o.role === 'bowl' ? deliveriesOf(tr, t) : { d: [], slow: 1 };
    return grid(tr, kept, orig, o.w, o.h, crowd, o.slow ?? found.slow, found.d.map((x) => tr.idx[x.i]));
  });
  for (const s of segs) {
    const scale = o.timeScale ?? 1;
    s.track.video = { t0: (o.start ?? 0) + seen[s.src[0]].t / scale, scale: scale / (s.track.slow ?? 1) };
  }
  return { segs, cuts: cuts.map((k) => orig[k]), repeated: seen.length - orig.length, crowd };
}

/** How many times slower than life a file plays, when the user says what rate it was filmed at. */
export function slowFrom(seen: Seen[], captureFps: number, timeScale = 1): number {
  const gap = quantile(seen.slice(1).map((s, i) => s.t - seen[i].t), 0.5) / timeScale;
  const fileFps = 1 / gap;
  return fileFps < 0.9 * captureFps ? captureFps / fileFps : 1;
}

/** Even time grid over one stretch, each point from the nearest decoded frame, or a gap if none is near. */
function grid(tr: Tracklet, kept: Seen[], orig: number[], w: number, h: number, crowd: number, slow: number, releases: number[]): Segment {
  const a0 = tr.idx[0], a1 = tr.idx[tr.idx.length - 1];
  const who = new Map(tr.idx.map((i, k) => [i, tr.c[k]]));
  const gaps: number[] = [];
  for (let k = a0 + 1; k <= a1; k++) gaps.push(kept[k].t - kept[k - 1].t);
  const step = quantile(gaps, 0.5) || 1 / 25;
  const n = Math.round((kept[a1].t - kept[a0].t) / step) + 1;
  const frames: RawFrame[] = [], src: number[] = [];
  const cam = new Float32Array(2 * n), cut = new Float32Array(n);
  let k = a0, dropped = 0;
  for (const g of gaps) if (g > 1.6 * step) dropped += Math.round(g / step) - 1;
  for (let g = 0; g < n; g++) {
    const tt = kept[a0].t + g * step;
    while (k < a1 && Math.abs(kept[k + 1].t - tt) <= Math.abs(kept[k].t - tt)) k++;
    const c = Math.abs(kept[k].t - tt) < 0.6 * step ? who.get(k) : undefined;
    frames.push({ t: (g * step) / slow, img: c?.img ?? null, world: c?.world ?? null });
    src.push(orig[k]);
    cam[2 * g] = kept[k].cam[0] - kept[a0].cam[0]; cam[2 * g + 1] = kept[k].cam[1] - kept[a0].cam[1];
    cut[g] = kept[k].cut;
  }
  const at = releases.map((r) => Math.max(0, Math.min(n - 1, Math.round((kept[r].t - kept[a0].t) / step))));
  return { track: { frames, w, h, fps: slow / step, dropped, crowd, cam, cut, slow, releases: at }, src, score: tr.score, why: tr.why };
}
