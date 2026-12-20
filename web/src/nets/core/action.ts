// The bowling action as a shape, not a speed. From any angle and at any playback speed the same thing
// happens: the front arm reaches up, it is pulled down while the bowling arm comes over the top, and the
// bowling arm is overhead for a shorter time than the front arm was. Speed limits fail on slow-motion video
// and from end-on cameras; this does not. Left and right are not needed, which matters because pose models
// often swap them while the arms cross.

export type Delivery = { /** Sample where the bowling arm is highest. */ i: number; /** Seconds the arm was overhead. */ over: number; score: number };

const med5 = (a: ArrayLike<number>) => Array.from(a, (_, i) => {
  const w: number[] = [];
  for (let q = i - 2; q <= i + 2; q++) if (q >= 0 && q < a.length && Number.isFinite(a[q])) w.push(a[q]);
  w.sort((p, q) => p - q);
  return w.length ? w[w.length >> 1] : NaN;
});

/**
 * Finds deliveries from how high each wrist is above the nose (in body heights) over time.
 * `smooth` for slow motion, where there are many samples per action; not for 25–30 fps real time, where
 * the arm is overhead for two or three frames only.
 */
export function armCycles(left: ArrayLike<number>, right: ArrayLike<number>, t: ArrayLike<number>, smooth = false): Delivery[] {
  const n = t.length;
  const l = smooth ? med5(left) : Array.from(left), r = smooth ? med5(right) : Array.from(right);
  const hi: number[] = [], lo: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = l[i], b = r[i];
    hi.push(Number.isFinite(a) && Number.isFinite(b) ? Math.max(a, b) : Number.isFinite(a) ? a : b);
    lo.push(Number.isFinite(a) && Number.isFinite(b) ? Math.min(a, b) : NaN);
  }
  // Humps: stretches with a hand above `LINE`, and how long they last at half their height.
  const LINE = 0.04;
  type Hump = { top: number; a: number; b: number; w: number; h: number };
  const humps: Hump[] = [];
  for (let i = 0; i < n; i++) {
    if (!(hi[i] > LINE)) continue;
    let b = i, top = i, miss = 0;
    for (let q = i; q < n && miss <= 2; q++) { if (hi[q] > LINE) { b = q; miss = 0; if (hi[q] > hi[top]) top = q; } else miss++; }
    const half = LINE + 0.5 * (hi[top] - LINE);
    let p = top, q = top;
    while (p > i && !(hi[p - 1] < half)) p--;
    while (q < b && !(hi[q + 1] < half)) q++;
    humps.push({ top, a: i, b, w: t[Math.min(n - 1, q + 1)] - t[p], h: hi[top] });
    i = b;
  }
  const out: Delivery[] = [];
  for (let k = 0; k < humps.length; k++) {
    const H = humps[k];
    if (H.h < 0.12) continue;
    // The other hand has been pulled down while this arm is at the top.
    const low: number[] = [];
    for (let q = H.a; q <= H.b; q++) if (Number.isFinite(lo[q])) low.push(lo[q]);
    low.sort((a, b) => a - b);
    const pulled = low.length ? low[low.length >> 1] : NaN;
    if (!(pulled < -0.15)) continue;
    // The front arm was up just before: allow 0.4 s for a slower gather, scaling up for slow motion.
    const before = k ? humps[k - 1] : undefined;
    const gap = before ? t[H.a] - t[before.b] : Infinity;
    const reach = before != null && gap < Math.max(0.4, 4 * H.w);
    if (!reach) continue;
    if (H.w > 2 * Math.max(before!.w, 0.04)) continue; // held up: an appeal, a signal or a follow-through
    const d = { i: H.top, over: H.w, score: Math.min(1, H.h / 0.25) * Math.min(1, -pulled / 0.3) };
    // Two in a row: the raised front arm can look like this too, and the bowling arm follows it.
    const last = out[out.length - 1];
    if (last && t[d.i] - t[last.i] < Math.max(0.4, 8 * Math.min(last.over, d.over))) { if (d.score >= 0.6 * last.score) out[out.length - 1] = d; }
    else out.push(d);
  }
  return out;
}

/**
 * How many times slower than life the video plays, from how long the bowling arm is overhead: about 0.08 s
 * in real time for anyone bowling overarm. Phones film at 2, 4 or 8 times, so the answer is one of those.
 */
export function slowMotion(d: Delivery[]): number {
  if (!d.length) return 1;
  const w = d.map((x) => x.over).sort((a, b) => a - b)[d.length >> 1];
  const f = w / 0.08;
  return f < 1.7 ? 1 : f < 2.8 ? 2 : f < 5.7 ? 4 : 8;
}
