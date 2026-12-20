// Shared shapes for the YOLOX + RTMPose pose engine. Everything in nets/rtm except pipeline.ts is plain
// maths with no browser APIs, so the parity check can run the very same code in Node against rtmlib.

/** One video frame: 8-bit RGB or RGBA, rows top to bottom (ImageData is RGBA). */
export type Pixels = { data: Uint8Array | Uint8ClampedArray; width: number; height: number; channels: 3 | 4 };

/** A model output as plain numbers. */
export type Out = { data: Float32Array; dims: readonly number[] };

/**
 * Runs one ONNX model on a float32 input and returns the named outputs. The browser passes onnxruntime-web
 * here and the parity check onnxruntime-node, so the pre- and post-processing around it is shared.
 */
export type Run = (input: Float32Array, dims: number[], outputs: string[]) => Promise<Record<string, Out>>;

/** Person box in source pixels: [x0, y0, x1, y1, score]. */
export type Box = [number, number, number, number, number];

/** Keypoints of one person: k × [x px, y px] and k raw model scores. */
export type Pose = { kp: Float32Array; score: Float32Array };

/** OpenCV's cvRound: nearest integer, halves to even. */
export function roundEven(v: number): number {
  const r = Math.round(v);
  return r - v === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

/**
 * a × b + c with a single rounding, as the fused multiply-add that compilers emit on ARM and recent x86.
 * OpenCV's matrix solve is built that way in the reference, and its rounding decides crop pixels.
 */
export function fma(a: number, b: number, c: number): number {
  const p = a * b;
  // Dekker: split each factor into high and low halves to get the product's rounding error exactly.
  const sa = 134217729 * a, ah = sa - (sa - a), al = a - ah;
  const sb = 134217729 * b, bh = sb - (sb - b), bl = b - bh;
  const e = ((ah * bh - p) + ah * bl + al * bh) + al * bl;
  const s = p + c, v = s - p;
  return s + (((p - (s - v)) + (c - v)) + e);
}
