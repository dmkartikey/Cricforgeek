// YOLOX-tiny person detector (trained on HumanArt), as rtmlib runs it: the frame is shrunk to fit a
// 416 × 416 square, pinned to the top-left corner on grey (114) padding, and fed as raw 0–255 BGR values.
import { roundEven, type Box, type Pixels, type Run } from './common.ts';

export const DET_SIZE = 416;
/**
 * The exported model already runs non-maximum suppression inside the graph (its outputs are `dets` and
 * `labels`), so rtmlib only keeps boxes scoring above 0.3 and does not apply its own 0.45 IoU NMS again.
 */
export const DET_SCORE = 0.3;

/**
 * Source index and 11-bit fixed-point weights for each output pixel along one axis, as OpenCV's
 * INTER_LINEAR resize computes them (pixel centres aligned, edges clamped, weights rounded in float32).
 */
function axis(dn: number, sn: number) {
  const scale = 1 / (dn / sn), f = Math.fround;
  const idx = new Int32Array(dn), w0 = new Int32Array(dn), w1 = new Int32Array(dn);
  for (let i = 0; i < dn; i++) {
    let fx = f((i + 0.5) * scale - 0.5), sx = Math.floor(fx);
    fx = f(fx - sx);
    if (sx < 0) { fx = 0; sx = 0; }
    if (sx >= sn - 1) { fx = 0; sx = sn - 1; }
    idx[i] = sx; w0[i] = roundEven(f(1 - fx) * 2048); w1[i] = roundEven(fx * 2048);
  }
  return { idx, w0, w1 };
}

/**
 * Letterboxed input tensor (1 × 3 × 416 × 416, BGR planes) and the scale from source pixels to it. The resize
 * reproduces OpenCV 4's 8-bit INTER_LINEAR bit for bit when shrinking (checked against OpenCV 4.11 on ARM),
 * so the detector sees what it sees under rtmlib. Enlarging a frame smaller than 416 px can differ by one
 * grey level on a few pixels.
 */
export function letterbox(px: Pixels, size = DET_SIZE): { input: Float32Array; ratio: number } {
  const input = new Float32Array(3 * size * size).fill(114);
  const { data, width: w, height: h, channels: n } = px;
  const ratio = Math.min(size / h, size / w);
  // Python's int() truncates, and OpenCV derives its steps from the rounded size, not from ratio.
  const nw = Math.floor(w * ratio), nh = Math.floor(h * ratio);
  const ax = axis(nw, w), ay = axis(nh, h);
  const width = nw * 3;
  const plane = size * size;
  const r0 = new Int32Array(width), r1 = new Int32Array(width);
  const row = (sy: number, out: Int32Array) => {
    const base = Math.min(sy, h - 1) * w;
    for (let x = 0; x < nw; x++) {
      const a = (base + ax.idx[x]) * n, b = (base + Math.min(ax.idx[x] + 1, w - 1)) * n;
      // Channel 0 of the model is blue: rtmlib feeds OpenCV's BGR frame unchanged.
      for (let c = 0; c < 3; c++) out[x * 3 + c] = data[a + 2 - c] * ax.w0[x] + data[b + 2 - c] * ax.w1[x];
    }
  };
  for (let y = 0; y < nh; y++) {
    row(ay.idx[y], r0); row(ay.idx[y] + 1, r1);
    const b0 = ay.w0[y], b1 = ay.w1[y];
    for (let i = 0; i < width; i++) {
      // OpenCV's 8-bit vertical pass: drops 4 bits, multiplies keeping the high 16, then rounds the last 2.
      const v = ((((r0[i] >> 4) * b0) >> 16) + (((r1[i] >> 4) * b1) >> 16) + 2) >> 2;
      const x = (i / 3) | 0, c = i - x * 3;
      input[c * plane + y * size + x] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
  }
  return { input, ratio };
}

/**
 * Boxes from the model's `dets` output (n × [x0, y0, x1, y1, score] in letterbox pixels), in source pixels.
 * Kept in float32 like rtmlib's NumPy arrays, which matters for matching its crops exactly.
 */
export function readDets(dets: Float32Array, ratio: number, minScore = DET_SCORE): Box[] {
  const out: Box[] = [], f = Math.fround, r = f(ratio);
  for (let i = 0; i + 5 <= dets.length; i += 5) {
    if (dets[i + 4] > minScore) out.push([f(dets[i] / r), f(dets[i + 1] / r), f(dets[i + 2] / r), f(dets[i + 3] / r), dets[i + 4]]);
  }
  return out;
}

/** People in the frame, best first as the model ranks them. */
export async function detectPeople(run: Run, px: Pixels): Promise<Box[]> {
  const { input, ratio } = letterbox(px);
  const out = await run(input, [1, 3, DET_SIZE, DET_SIZE], ['dets']);
  return readDets(out.dets.data, ratio);
}
