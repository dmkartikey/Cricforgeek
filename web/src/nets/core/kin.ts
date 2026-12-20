// Turns raw pose frames into clean joint trajectories: drops low-confidence points, fills short gaps,
// filters each joint with a cutoff that suits how fast it moves, and estimates the player's height in pixels
// frame by frame so every distance can be read in body heights (or metres when the player gives a height).
import { fillGaps, lowpass, median, quantile, rollingQuantile } from './signal.ts';
import { fixSwaps } from './swaps.ts';
import { LM, N_LM } from './types.ts';
import type { RawTrack, Side } from './types.ts';

/** Visibility below this is treated as a missing point. */
const MIN_VIS = 0.35;

/**
 * Cutoffs (Hz) by joint. Trunk and head move slowly; wrists and elbows in a bowling action or a bat swing
 * move fastest, so they keep more of the signal. Values follow common practice for 2D video in cricket
 * biomechanics (roughly 6–15 Hz).
 */
function cutoff(j: number): number {
  if (j === LM.lWr || j === LM.rWr || (j >= 17 && j <= 22)) return 15;
  if (j === LM.lEl || j === LM.rEl) return 13;
  if (j >= 25) return 11; // knees, ankles, feet
  return 8;
}

// Segment lengths as a share of standing height, from standard anthropometric tables (Drillis & Contini;
// Winter): ankle 0.039 H, knee 0.285 H, hip 0.530 H, shoulder 0.818 H, nose about 0.92 H. So the shin is
// 0.246 H, the thigh 0.245 H, hip to shoulder 0.288 H and shoulder to nose about 0.10 H.

export class Kin {
  readonly n: number;
  readonly t: Float64Array;
  readonly fps: number;
  readonly w: number;
  readonly h: number;
  /** Filtered image coordinates in pixels, NaN where missing. Use these for drawing and for angles. */
  readonly X: Float64Array[] = [];
  readonly Y: Float64Array[] = [];
  /**
   * The same points with the camera's own movement taken out (a broadcast or phone camera following the
   * player), so a planted foot stays still. Use these for anything about speed or travel. Equal to X and Y
   * when the camera did not move or the engine did not measure it.
   */
  readonly SX: Float64Array[] = [];
  readonly SY: Float64Array[] = [];
  /** Cumulative camera offset per frame in pixels (image content shift since the first frame). */
  readonly camX: Float64Array;
  readonly camY: Float64Array;
  /** Raw visibility per joint (0 where the player was not found). */
  readonly V: Float64Array[] = [];
  /** Whether the pose model gave a 3D estimate at all. */
  readonly has3d: boolean;
  /** Filtered world coordinates in metres (pose model's 3D estimate). */
  readonly WX: Float64Array[] = [];
  readonly WY: Float64Array[] = [];
  readonly WZ: Float64Array[] = [];
  /** Player's standing height in pixels, per frame. */
  readonly stature: Float64Array;
  readonly found: Float64Array;
  /** How many left/right limb mix-ups were undone (see swaps.ts). */
  readonly swapped: number;

  constructor(track: RawTrack) {
    // Undo left/right mix-ups from the pose model before anything else reads the limbs.
    const { frames: fr, swapped } = fixSwaps(track.frames);
    this.swapped = swapped;
    this.n = fr.length;
    this.fps = track.fps;
    this.w = track.w; this.h = track.h;
    this.t = Float64Array.from(fr.map((f) => f.t));
    this.found = Float64Array.from(fr.map((f) => (f.img ? 1 : 0)));
    const maxGap = Math.max(1, Math.round(0.12 * track.fps));
    const cam = (track as RawTrack & { cam?: Float32Array }).cam;
    this.camX = new Float64Array(this.n); this.camY = new Float64Array(this.n);
    if (cam && cam.length >= 2 * this.n) for (let i = 0; i < this.n; i++) { this.camX[i] = cam[2 * i]; this.camY[i] = cam[2 * i + 1]; }
    // A model with no 3D estimate fills it with zeros. Those are not positions: read as such they became
    // confident-looking 0° angles.
    const flat = fr.map((f) => !f.world || f.world.every((q) => q === 0));
    this.has3d = flat.some((q) => !q);
    for (let j = 0; j < N_LM; j++) {
      const x = new Float64Array(this.n).fill(NaN), y = new Float64Array(this.n).fill(NaN), v = new Float64Array(this.n);
      const wx = new Float64Array(this.n).fill(NaN), wy = new Float64Array(this.n).fill(NaN), wz = new Float64Array(this.n).fill(NaN);
      for (let i = 0; i < this.n; i++) {
        const im = fr[i].img, wo = fr[i].world;
        if (!im) continue;
        v[i] = im[j * 3 + 2];
        if (v[i] < MIN_VIS) continue;
        x[i] = im[j * 3] - this.camX[i]; y[i] = im[j * 3 + 1] - this.camY[i];
        if (wo && !flat[i]) { wx[i] = wo[j * 3]; wy[i] = wo[j * 3 + 1]; wz[i] = wo[j * 3 + 2]; }
      }
      const fc = cutoff(j);
      const sx = lowpass(fillGaps(x, maxGap), fc, track.fps), sy = lowpass(fillGaps(y, maxGap), fc, track.fps);
      this.SX.push(sx); this.SY.push(sy);
      this.X.push(sx.map((v, i) => v + this.camX[i])); this.Y.push(sy.map((v, i) => v + this.camY[i]));
      this.V.push(v);
      this.WX.push(lowpass(fillGaps(wx, maxGap), Math.min(fc, 10), track.fps));
      this.WY.push(lowpass(fillGaps(wy, maxGap), Math.min(fc, 10), track.fps));
      this.WZ.push(lowpass(fillGaps(wz, maxGap), Math.min(fc, 10), track.fps));
    }
    this.stature = this.estimateStature();
  }

  /** Index of the frame nearest to time t. */
  at(t: number): number {
    let lo = 0, hi = this.n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (this.t[m] < t) lo = m; else hi = m; }
    return Math.abs(this.t[lo] - t) <= Math.abs(this.t[hi] - t) ? lo : hi;
  }

  x(j: number, i: number) { return this.X[j][i]; }
  y(j: number, i: number) { return this.Y[j][i]; }
  ok(j: number, i: number) { return Number.isFinite(this.X[j][i]) && Number.isFinite(this.Y[j][i]); }

  /** Midpoint of two joints as a series, in image coordinates (or camera-stabilised with stable = true). */
  mid(a: number, b: number, stable = false): { x: Float64Array; y: Float64Array } {
    const X = stable ? this.SX : this.X, Y = stable ? this.SY : this.Y;
    const x = new Float64Array(this.n), y = new Float64Array(this.n);
    for (let i = 0; i < this.n; i++) { x[i] = (X[a][i] + X[b][i]) / 2; y[i] = (Y[a][i] + Y[b][i]) / 2; }
    return { x, y };
  }

  /** Player height in pixels per frame. Each segment's length only shrinks when it points at the camera,
   *  so a rolling maximum over half a second recovers the true length while still following a player who
   *  walks towards or away from the camera. */
  private estimateStature(): Float64Array {
    const seg = (a: number, b: number) => {
      const s = new Float64Array(this.n).fill(NaN);
      for (let i = 0; i < this.n; i++) s[i] = Math.hypot(this.X[a][i] - this.X[b][i], this.Y[a][i] - this.Y[b][i]);
      return s;
    };
    const best = (l: Float64Array, r: Float64Array) => l.map((v, i) => Math.max(Number.isFinite(v) ? v : -Infinity, Number.isFinite(r[i]) ? r[i] : -Infinity)).map((v) => (v === -Infinity ? NaN : v));
    const shin = best(seg(LM.lKnee, LM.lAnk), seg(LM.rKnee, LM.rAnk));
    const thigh = best(seg(LM.lHip, LM.lKnee), seg(LM.rHip, LM.rKnee));
    const hip = this.mid(LM.lHip, LM.rHip), sh = this.mid(LM.lSh, LM.rSh);
    const trunk = new Float64Array(this.n), neck = new Float64Array(this.n);
    for (let i = 0; i < this.n; i++) {
      trunk[i] = Math.hypot(sh.x[i] - hip.x[i], sh.y[i] - hip.y[i]);
      neck[i] = Math.hypot(this.X[LM.nose][i] - sh.x[i], this.Y[LM.nose][i] - sh.y[i]);
    }
    const half = Math.max(2, Math.round(0.5 * this.fps));
    const sum = new Float64Array(this.n);
    const top = (a: Float64Array) => rollingQuantile(a, half, 0.85);
    const segs: [Float64Array, number][] = [[top(shin), 0.246], [top(thigh), 0.245], [top(trunk), 0.288], [top(neck), 0.1]];
    for (let i = 0; i < this.n; i++) {
      // Use whichever segments are visible (legs can be out of frame), scaled by their share of height.
      let len = 0, share = 0;
      for (const [v, r] of segs) if (Number.isFinite(v[i])) { len += v[i]; share += r; }
      sum[i] = share >= 0.38 ? len / share : NaN;
    }
    // Fill any frame without a full skeleton from its neighbours, then steady it.
    const filled = fillGaps(sum, this.n);
    const m = median(filled);
    for (let i = 0; i < this.n; i++) if (!Number.isFinite(filled[i])) filled[i] = m;
    return lowpass(filled, 1, this.fps);
  }

  /** Player height as a share of the frame height (median), for the quality check. */
  sizeInFrame() { return median(this.stature) / this.h; }

  /** Median visibility of a set of joints over frames where the player was found. */
  visibility(joints: number[], from = 0, to = this.n - 1): number {
    const v: number[] = [];
    for (let i = from; i <= to; i++) if (this.found[i]) for (const j of joints) v.push(this.V[j][i]);
    return quantile(v, 0.5);
  }
}

export const J = (side: Side) => side === 'L'
  ? { sh: LM.lSh, el: LM.lEl, wr: LM.lWr, hip: LM.lHip, knee: LM.lKnee, ank: LM.lAnk, heel: LM.lHeel, toe: LM.lToe, ear: LM.lEar, eye: LM.lEye }
  : { sh: LM.rSh, el: LM.rEl, wr: LM.rWr, hip: LM.rHip, knee: LM.rKnee, ank: LM.rAnk, heel: LM.rHeel, toe: LM.rToe, ear: LM.rEar, eye: LM.rEye };

/** Interior angle at b (degrees) in the image plane, NaN if any point is missing. */
export function angle(k: Kin, a: number, b: number, c: number, i: number): number {
  const ux = k.X[a][i] - k.X[b][i], uy = k.Y[a][i] - k.Y[b][i];
  const vx = k.X[c][i] - k.X[b][i], vy = k.Y[c][i] - k.Y[b][i];
  const d = Math.hypot(ux, uy) * Math.hypot(vx, vy);
  if (!(d > 0)) return NaN;
  return (Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy) / d))) * 180) / Math.PI;
}

/** Angle of the segment a→b from straight up, in degrees, 0–180. Image y points down. */
export function fromVertical(ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = ay - by; // dy > 0 when b is above a
  return (Math.atan2(Math.abs(dx), dy) * 180) / Math.PI;
}

/** Signed lean of a→b from vertical: positive when b is towards +x of a. */
export function leanX(ax: number, ay: number, bx: number, by: number): number {
  return (Math.atan2(bx - ax, ay - by) * 180) / Math.PI;
}
