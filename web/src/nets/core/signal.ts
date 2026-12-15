// Signal processing for pose tracks: gap filling, a zero-lag Butterworth low-pass (the standard filter in
// sports biomechanics), and derivatives. Missing samples are NaN throughout.

/** Fill runs of NaN no longer than maxGap samples by straight-line interpolation. Edges stay NaN. */
export function fillGaps(a: Float64Array, maxGap: number): Float64Array {
  const out = Float64Array.from(a);
  let i = 0;
  const n = a.length;
  while (i < n) {
    if (!Number.isNaN(out[i])) { i++; continue; }
    const start = i;
    while (i < n && Number.isNaN(out[i])) i++;
    const len = i - start;
    if (start > 0 && i < n && len <= maxGap) {
      const a0 = out[start - 1], a1 = out[i];
      for (let k = 0; k < len; k++) out[start + k] = a0 + ((a1 - a0) * (k + 1)) / (len + 1);
    }
  }
  return out;
}

/** Second-order Butterworth low-pass coefficients for cutoff fc at sample rate fs. */
function butter2(fc: number, fs: number) {
  const K = Math.tan((Math.PI * fc) / fs);
  const norm = 1 / (1 + Math.SQRT2 * K + K * K);
  const b0 = K * K * norm;
  return { b0, b1: 2 * b0, b2: b0, a1: 2 * (K * K - 1) * norm, a2: (1 - Math.SQRT2 * K + K * K) * norm };
}

function biquad(x: number[], c: ReturnType<typeof butter2>): number[] {
  const y = new Array<number>(x.length);
  let x1 = x[0], x2 = x[0], y1 = x[0], y2 = x[0];
  for (let i = 0; i < x.length; i++) {
    const v = c.b0 * x[i] + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}

/**
 * Zero-lag 4th-order Butterworth (2nd order run forwards then backwards), cutoff corrected for the double
 * pass (Winter, Biomechanics and Motor Control of Human Movement). Each unbroken run of samples is filtered
 * on its own, with reflected padding so the ends do not droop. If the cutoff is near the Nyquist frequency
 * the data cannot be smoothed without losing real movement, so it is returned as it is.
 */
export function lowpass(a: Float64Array, fc: number, fs: number): Float64Array {
  const fcAdj = fc / 0.802;
  if (fcAdj >= 0.45 * fs) return Float64Array.from(a);
  const c = butter2(fcAdj, fs);
  const out = Float64Array.from(a);
  let i = 0;
  const n = a.length;
  while (i < n) {
    if (Number.isNaN(a[i])) { i++; continue; }
    const s = i;
    while (i < n && !Number.isNaN(a[i])) i++;
    const seg = Array.from(a.subarray(s, i));
    if (seg.length < 4) continue;
    const pad = Math.min(seg.length - 1, Math.max(3, Math.round(fs / fcAdj)));
    const head = seg.slice(1, pad + 1).reverse().map((v) => 2 * seg[0] - v);
    const tail = seg.slice(-pad - 1, -1).reverse().map((v) => 2 * seg[seg.length - 1] - v);
    let x = [...head, ...seg, ...tail];
    x = biquad(x, c).reverse();
    x = biquad(x, c).reverse();
    for (let k = 0; k < seg.length; k++) out[s + k] = x[pad + k];
  }
  return out;
}

/** Central-difference derivative with respect to time t (seconds). NaN where a neighbour is missing. */
export function deriv(a: Float64Array, t: Float64Array): Float64Array {
  const n = a.length;
  const d = new Float64Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    const i0 = i > 0 ? i - 1 : i, i1 = i < n - 1 ? i + 1 : i;
    if (i0 === i1) continue;
    const v = (a[i1] - a[i0]) / (t[i1] - t[i0]);
    if (Number.isFinite(v)) d[i] = v;
  }
  return d;
}

/** Speed of a 2D point from its x and y series. */
export function speed2(x: Float64Array, y: Float64Array, t: Float64Array): Float64Array {
  const dx = deriv(x, t), dy = deriv(y, t);
  return dx.map((v, i) => Math.hypot(v, dy[i]));
}

export function median(v: ArrayLike<number>): number {
  const a = Array.from(v).filter((x) => Number.isFinite(x)).sort((p, q) => p - q);
  if (!a.length) return NaN;
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

export function quantile(v: ArrayLike<number>, q: number): number {
  const a = Array.from(v).filter((x) => Number.isFinite(x)).sort((p, r) => p - r);
  if (!a.length) return NaN;
  const pos = (a.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return a[lo] + (a[hi] - a[lo]) * (pos - lo);
}

export function mean(v: ArrayLike<number>): number {
  let s = 0, n = 0;
  for (let i = 0; i < v.length; i++) if (Number.isFinite(v[i])) { s += v[i]; n++; }
  return n ? s / n : NaN;
}

export function sd(v: ArrayLike<number>): number {
  const m = mean(v);
  let s = 0, n = 0;
  for (let i = 0; i < v.length; i++) if (Number.isFinite(v[i])) { s += (v[i] - m) ** 2; n++; }
  return n > 1 ? Math.sqrt(s / (n - 1)) : NaN;
}

/** Index of the largest finite value in [from, to] (inclusive), or -1. */
export function argmax(a: ArrayLike<number>, from = 0, to = a.length - 1): number {
  let best = -1, bv = -Infinity;
  for (let i = Math.max(0, from); i <= Math.min(a.length - 1, to); i++) if (Number.isFinite(a[i]) && a[i] > bv) { bv = a[i]; best = i; }
  return best;
}

export function argmin(a: ArrayLike<number>, from = 0, to = a.length - 1): number {
  let best = -1, bv = Infinity;
  for (let i = Math.max(0, from); i <= Math.min(a.length - 1, to); i++) if (Number.isFinite(a[i]) && a[i] < bv) { bv = a[i]; best = i; }
  return best;
}

/** Rolling quantile over a centred window of ±half samples, ignoring NaN. Robust to single-frame spikes. */
export function rollingQuantile(a: Float64Array, half: number, q: number): Float64Array {
  const out = new Float64Array(a.length).fill(NaN);
  for (let i = 0; i < a.length; i++) {
    const w: number[] = [];
    for (let k = Math.max(0, i - half); k <= Math.min(a.length - 1, i + half); k++) if (Number.isFinite(a[k])) w.push(a[k]);
    if (!w.length) continue;
    w.sort((x, y) => x - y);
    const pos = (w.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
    out[i] = w[lo] + (w[hi] - w[lo]) * (pos - lo);
  }
  return out;
}

/** Peaks above a threshold that are at least minSep samples apart, highest first kept. */
export function peaks(a: ArrayLike<number>, thr: number, minSep: number): number[] {
  const cand: number[] = [];
  for (let i = 1; i < a.length - 1; i++) {
    const v = a[i];
    if (!(v >= thr)) continue;
    const l = Number.isFinite(a[i - 1]) ? a[i - 1] : -Infinity, r = Number.isFinite(a[i + 1]) ? a[i + 1] : -Infinity;
    if (v >= l && v > r) cand.push(i);
  }
  cand.sort((p, q) => a[q] - a[p]);
  const kept: number[] = [];
  for (const c of cand) if (kept.every((k) => Math.abs(k - c) >= minSep)) kept.push(c);
  return kept.sort((p, q) => p - q);
}
