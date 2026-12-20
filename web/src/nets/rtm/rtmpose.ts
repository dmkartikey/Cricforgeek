// RTMPose-m (Halpe-26: body, face points and feet) on one person crop, as rtmlib runs it. Each box is padded
// by a quarter, widened or heightened to the model's 3:4 shape, warped to 192 × 256 and normalised; the
// model answers with SimCC: for each joint, a score per half-pixel along x and along y.
import { fma, roundEven, type Box, type Pixels, type Pose, type Run } from './common.ts';

export const POSE_W = 192, POSE_H = 256;
export const N_HALPE = 26;
const SPLIT = 2; // SimCC bins per input pixel
// ImageNet mean and spread in RGB order, which rtmlib applies to OpenCV's BGR channels as they are.
const MEAN = [123.675, 116.28, 103.53], STD = [58.395, 57.12, 57.375];

export type Crop = { cx: number; cy: number; sw: number; sh: number };

/**
 * Crop centre and size in source pixels for one box (rtmlib's bbox_xyxy2cs with padding 1.25, then made 3:4).
 * Detector boxes are float32 in rtmlib and boxes carried over from keypoints are float64; a box whose corners
 * are all exact float32 values is treated as float32 so that the crop matches rtmlib's to the last bit.
 */
export function cropOf(b: Box): Crop {
  const f32 = b.slice(0, 4).every((v) => Math.fround(v) === v);
  const f = f32 ? Math.fround : (v: number) => v;
  const cx = f(f(b[0] + b[2]) * 0.5), cy = f(f(b[1] + b[3]) * 0.5);
  const bw = f(f(b[2] - b[0]) * 1.25), bh = f(f(b[3] - b[1]) * 1.25);
  const aspect = POSE_W / POSE_H;
  return bw > f(bh * aspect) ? { cx, cy, sw: bw, sh: f(bw / aspect) } : { cx, cy, sw: f(bh * aspect), sh: bh };
}

/**
 * The source-from-crop affine matrix, computed the way rtmlib and OpenCV do: three float32 point pairs,
 * OpenCV's 6 × 6 LU solve (getAffineTransform, with fused multiply-adds as compiled for ARM), then
 * warpAffine's own inversion. Doing it the long way keeps the rounding identical, and with it every pixel.
 */
function sourceMatrix(c: Crop): number[] {
  const f = Math.fround;
  const s0 = [f(c.cx), f(c.cy)], s1 = [f(c.cx), f(c.cy - c.sw * 0.5)];
  const s2 = [f(s1[0] - f(s0[1] - s1[1])), f(s1[1] + f(s0[0] - s1[0]))];
  const src = [s0, s1, s2], dst = [[POSE_W / 2, POSE_H / 2], [POSE_W / 2, POSE_H / 2 - POSE_W / 2], [0, POSE_H / 2 - POSE_W / 2]];
  const A = new Array<number>(36).fill(0), B = new Array<number>(6).fill(0);
  for (let i = 0; i < 3; i++) {
    const j = i * 12, k = i * 12 + 6;
    A[j] = A[k + 3] = src[i][0]; A[j + 1] = A[k + 4] = src[i][1]; A[j + 2] = A[k + 5] = 1;
    B[i * 2] = dst[i][0]; B[i * 2 + 1] = dst[i][1];
  }
  for (let i = 0; i < 6; i++) {
    let p = i;
    for (let j = i + 1; j < 6; j++) if (Math.abs(A[j * 6 + i]) > Math.abs(A[p * 6 + i])) p = j;
    if (p !== i) {
      for (let j = i; j < 6; j++) [A[i * 6 + j], A[p * 6 + j]] = [A[p * 6 + j], A[i * 6 + j]];
      [B[i], B[p]] = [B[p], B[i]];
    }
    const d = -1 / A[i * 6 + i];
    for (let j = i + 1; j < 6; j++) {
      const al = A[j * 6 + i] * d;
      for (let k = i + 1; k < 6; k++) A[j * 6 + k] = fma(al, A[i * 6 + k], A[j * 6 + k]);
      B[j] = fma(al, B[i], B[j]);
    }
  }
  for (let i = 5; i >= 0; i--) {
    let s = B[i];
    for (let k = i + 1; k < 6; k++) s = fma(-A[i * 6 + k], B[k], s);
    B[i] = s / A[i * 6 + i];
  }
  const M = B;
  let D = M[0] * M[4] - M[1] * M[3];
  D = D !== 0 ? 1 / D : 0;
  const a11 = M[4] * D, a22 = M[0] * D, a12 = M[1] * -D, a21 = M[3] * -D;
  return [a11, a12, -a11 * M[2] - a12 * M[5], a21, a22, -a21 * M[2] - a22 * M[5]];
}

/**
 * Writes one normalised 3 × 256 × 192 crop into `out` at `offset`. This is OpenCV's 8-bit bilinear
 * warpAffine: source positions in 1/32-pixel steps, integer weights, pixels beyond the frame black.
 */
export function warpCrop(px: Pixels, c: Crop, out: Float32Array, offset: number) {
  const { data, width: w, height: h, channels: n } = px;
  const M = sourceMatrix(c), plane = POSE_W * POSE_H;
  const adx = new Int32Array(POSE_W), bdx = new Int32Array(POSE_W);
  for (let x = 0; x < POSE_W; x++) { adx[x] = roundEven(M[0] * x * 1024); bdx[x] = roundEven(M[3] * x * 1024); }
  for (let y = 0; y < POSE_H; y++) {
    const X0 = roundEven((M[1] * y + M[2]) * 1024) + 16, Y0 = roundEven((M[4] * y + M[5]) * 1024) + 16;
    for (let x = 0; x < POSE_W; x++) {
      const X = (X0 + adx[x]) >> 5, Y = (Y0 + bdx[x]) >> 5;
      const sx = X >> 5, sy = Y >> 5, a = X & 31, b = Y & 31, o = offset + y * POSE_W + x;
      const inX0 = sx >= 0 && sx < w, inX1 = sx + 1 >= 0 && sx + 1 < w, inY0 = sy >= 0 && sy < h, inY1 = sy + 1 >= 0 && sy + 1 < h;
      const p00 = (sy * w + sx) * n, p10 = p00 + w * n;
      for (let ch = 0; ch < 3; ch++) {
        // Model channel ch is OpenCV channel ch: blue first, so read RGB pixels back to front.
        const k = 2 - ch;
        const v00 = inY0 && inX0 ? data[p00 + k] : 0, v01 = inY0 && inX1 ? data[p00 + n + k] : 0;
        const v10 = inY1 && inX0 ? data[p10 + k] : 0, v11 = inY1 && inX1 ? data[p10 + n + k] : 0;
        const v = (((32 - b) * ((32 - a) * v00 + a * v01) + b * ((32 - a) * v10 + a * v11)) * 32 + (1 << 14)) >> 15;
        out[o + ch * plane] = (v - MEAN[ch]) / STD[ch];
      }
    }
  }
}

/**
 * Keypoints for person `n` from the SimCC outputs: the best bin on each axis, its score the mean of the two
 * peaks (rtmlib's 2D rule). A joint with no positive peak is placed at bin −1, as rtmlib does.
 */
export function decodeSimcc(sx: Float32Array, sy: Float32Array, n: number, k: number, c: Crop): Pose {
  const wx = POSE_W * SPLIT, wy = POSE_H * SPLIT;
  const kp = new Float32Array(k * 2), score = new Float32Array(k);
  for (let j = 0; j < k; j++) {
    const ox = (n * k + j) * wx, oy = (n * k + j) * wy;
    let bx = 0, mx = sx[ox], by = 0, my = sy[oy];
    for (let i = 1; i < wx; i++) if (sx[ox + i] > mx) { mx = sx[ox + i]; bx = i; }
    for (let i = 1; i < wy; i++) if (sy[oy + i] > my) { my = sy[oy + i]; by = i; }
    const v = 0.5 * (mx + my);
    if (v <= 0) { bx = -1; by = -1; }
    kp[j * 2] = (bx / SPLIT / POSE_W) * c.sw + c.cx - c.sw / 2;
    kp[j * 2 + 1] = (by / SPLIT / POSE_H) * c.sh + c.cy - c.sh / 2;
    score[j] = v;
  }
  return { kp, score };
}

/** Pose of every boxed person, in one batched model run. */
export async function estimatePoses(run: Run, px: Pixels, boxes: Box[]): Promise<Pose[]> {
  if (!boxes.length) return [];
  const crops = boxes.map(cropOf);
  const size = 3 * POSE_W * POSE_H;
  const input = new Float32Array(size * crops.length);
  crops.forEach((c, i) => warpCrop(px, c, input, i * size));
  const out = await run(input, [crops.length, 3, POSE_H, POSE_W], ['simcc_x', 'simcc_y']);
  const k = out.simcc_x.dims[1];
  return crops.map((c, i) => decodeSimcc(out.simcc_x.data, out.simcc_y.data, i, k, c));
}
