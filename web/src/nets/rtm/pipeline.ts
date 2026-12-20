// The YOLOX + RTMPose engine in the browser, on onnxruntime-web. It finds small and distant players that
// MediaPipe misses (a bowler on a broadcast wide shot), because every person is cropped and enlarged before
// the pose model sees them. Models and runtime come from this site; nothing is uploaded.
import type { InferenceSession } from 'onnxruntime-web';
import type { Cand } from '../core/select.ts';
import type { Out, Pixels, Run } from './common.ts';
import { createTracker, toCand } from './people.ts';
import { estimatePoses, POSE_H, POSE_W } from './rtmpose.ts';
import { DET_SIZE, detectPeople } from './yolox.ts';

export const DET_FILE = 'yolox_tiny_humanart.onnx';
export const POSE_FILE = 'rtmpose_m_halpe26.onnx';

/** Frames taller than this are shrunk first, as in the lab: faster, and the models gain nothing from more. */
const MAX_H = 720;

export type PoseEngine = {
  /** Everyone found in this frame, in source pixels (w × h). Call once per frame, in order, without overlap. */
  detect(frame: ImageData | HTMLVideoElement | HTMLCanvasElement, w: number, h: number): Promise<Cand[]>;
  /** Forget the boxes carried over from the last frame: call at a camera cut or before a new clip. */
  reset(): void;
  close(): void;
  /** Where the models run, once loaded. */
  backend(): 'webgpu' | 'wasm' | null;
};

type Ort = typeof import('onnxruntime-web');

function runner(ort: Ort, s: InferenceSession): Run {
  return async (input, dims, outputs) => {
    const res = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', input, dims) }, outputs);
    const out: Record<string, Out> = {};
    for (const n of outputs) out[n] = { data: res[n].data as Float32Array, dims: res[n].dims };
    return out;
  };
}

/** The engine. Nothing is downloaded until the first frame arrives. */
export function createPoseEngine({ modelBase, preferWebGPU = true }: { modelBase: string; preferWebGPU?: boolean }): PoseEngine {
  let ready: Promise<{ det: Run; pose: Run; sessions: InferenceSession[]; ep: 'webgpu' | 'wasm' }> | null = null;
  let ep: 'webgpu' | 'wasm' | null = null;
  let canvas: HTMLCanvasElement | OffscreenCanvas | null = null;
  let closed = false;

  const load = async () => {
    const ort = await import('onnxruntime-web');
    const base = new URL(modelBase, location.href).href;
    ort.env.wasm.wasmPaths = `${base}ort/`;
    // Threads need a cross-origin-isolated page (GitHub Pages is not); one thread otherwise.
    ort.env.wasm.numThreads = globalThis.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
    const fetchModel = async (f: string) => {
      const r = await fetch(`${base}${f}`);
      if (!r.ok) throw new Error(`The pose model ${f} could not be loaded (HTTP ${r.status}).`);
      return new Uint8Array(await r.arrayBuffer());
    };
    const [detBytes, poseBytes] = await Promise.all([fetchModel(DET_FILE), fetchModel(POSE_FILE)]);
    const eps: ('webgpu' | 'wasm')[] = preferWebGPU && 'gpu' in navigator ? ['webgpu', 'wasm'] : ['wasm'];
    let err: unknown;
    for (const kind of eps) {
      const sessions: InferenceSession[] = [];
      try {
        for (const b of [detBytes, poseBytes]) sessions.push(await ort.InferenceSession.create(b, { executionProviders: [kind] }));
        const [det, pose] = sessions.map((s) => runner(ort, s));
        // One blank run each: a GPU that cannot run some layer fails here rather than mid-clip, and the
        // shaders are compiled before the first real frame.
        await det(new Float32Array(3 * DET_SIZE * DET_SIZE), [1, 3, DET_SIZE, DET_SIZE], ['dets']);
        await pose(new Float32Array(3 * POSE_W * POSE_H), [1, 3, POSE_H, POSE_W], ['simcc_x', 'simcc_y']);
        ep = kind;
        return { det, pose, sessions, ep: kind };
      } catch (e) {
        err = e;
        for (const s of sessions) s.release().catch(() => {});
      }
    }
    throw err instanceof Error ? err : new Error('The pose model could not start on this device.');
  };

  let tracker: ReturnType<typeof createTracker> | null = null;

  /** The frame's pixels, shrunk so the shorter side is at most 720 (portrait phone video keeps its detail); s is the shrink factor. */
  const pixels = (frame: ImageData | HTMLVideoElement | HTMLCanvasElement, w: number, h: number): { px: Pixels; s: number } => {
    const s = Math.min(w, h) > MAX_H ? MAX_H / Math.min(w, h) : 1;
    if (frame instanceof ImageData && s === 1) return { px: { data: frame.data, width: frame.width, height: frame.height, channels: 4 }, s };
    const dw = Math.round(w * s), dh = Math.round(h * s);
    if (!canvas) canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(dw, dh) : document.createElement('canvas');
    if (canvas.width !== dw || canvas.height !== dh) { canvas.width = dw; canvas.height = dh; }
    const ctx = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
    ctx.imageSmoothingQuality = 'high';
    if (frame instanceof ImageData) {
      const tmp = document.createElement('canvas');
      tmp.width = frame.width; tmp.height = frame.height;
      tmp.getContext('2d')!.putImageData(frame, 0, 0);
      ctx.drawImage(tmp, 0, 0, dw, dh);
    } else ctx.drawImage(frame, 0, 0, dw, dh);
    const d = ctx.getImageData(0, 0, dw, dh);
    return { px: { data: d.data, width: dw, height: dh, channels: 4 }, s };
  };

  return {
    async detect(frame, w, h) {
      if (closed) throw new Error('The pose engine has been closed.');
      ready ??= load().catch((e) => { ready = null; throw e; });
      const m = await ready;
      tracker ??= createTracker((px) => detectPeople(m.det, px), (px, b) => estimatePoses(m.pose, px, b));
      const { px, s } = pixels(frame, w, h);
      const poses = await tracker.step(px);
      if (s !== 1) for (const p of poses) for (let i = 0; i < p.kp.length; i++) p.kp[i] /= s;
      return poses.map((p) => toCand(p, w, h));
    },
    reset() { tracker?.reset(); },
    close() {
      closed = true;
      ready?.then((m) => m.sessions.forEach((s) => s.release().catch(() => {}))).catch(() => {});
      ready = null;
      tracker = null;
    },
    backend: () => ep,
  };
}
