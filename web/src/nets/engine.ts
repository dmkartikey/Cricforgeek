// Runs the pose model over a video in the browser. Nothing is uploaded: the model files come from this
// site, and the video is read frame by frame on the player's own device.
import type { PoseLandmarker } from '@mediapipe/tasks-vision';
import type { RawFrame, RawTrack } from './core/types';
import { selectPlayer, type Cand, type Pick } from './core/select';

export type ModelKind = 'heavy' | 'full';
export const MODEL_SIZE: Record<ModelKind, string> = { heavy: '30 MB', full: '9 MB' };

const base = () => `${import.meta.env.BASE_URL}nets/`;

/**
 * The MediaPipe library posts usage logs to Google. The site's security policy already blocks that
 * request; answering it here as well keeps the console clean and makes the intent explicit.
 */
let muted = false;
function muteTelemetry() {
  if (muted) return;
  muted = true;
  const real = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('https://odml.pa.googleapis.com/')) return Promise.resolve(new Response(null, { status: 204 }));
    return real(input, init);
  };
}

let loaded: { kind: ModelKind; lm: PoseLandmarker; gpu: boolean } | null = null;
let lastTs = 0;

export async function loadModel(kind: ModelKind): Promise<{ lm: PoseLandmarker; gpu: boolean }> {
  if (loaded?.kind === kind) return loaded;
  loaded?.lm.close();
  loaded = null;
  muteTelemetry();
  const { FilesetResolver, PoseLandmarker } = await import('@mediapipe/tasks-vision');
  const files = await FilesetResolver.forVisionTasks(new URL(`${base()}wasm`, location.href).href);
  let err: unknown;
  for (const delegate of ['GPU', 'CPU'] as const) {
    try {
      const lm = await PoseLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: `${base()}pose_landmarker_${kind}.task`, delegate },
        runningMode: 'VIDEO',
        numPoses: 3,
        minPoseDetectionConfidence: 0.5,
        minPosePresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });
      loaded = { kind, lm, gpu: delegate === 'GPU' };
      return loaded;
    } catch (e) { err = e; }
  }
  throw err instanceof Error ? err : new Error('The pose model could not start on this device.');
}

type Opts = {
  start: number; end: number;
  /** Real seconds per second of video from the source itself: the playback speed of a recorded YouTube clip. */
  timeScale: number;
  /** Frame rate the camera captured at, for slow-motion clips; the file may play it back slower. */
  captureFps?: number;
  model: ModelKind;
  pick?: Pick;
  signal?: AbortSignal;
  onProgress?: (frac: number, frame: RawFrame | null) => void;
};

/** Pose centre and size from normalised landmarks, for following the same player across frames. */
function centre(lm: { x: number; y: number; visibility?: number }[]) {
  const idx = [11, 12, 23, 24];
  const x = idx.reduce((s, i) => s + lm[i].x, 0) / 4, y = idx.reduce((s, i) => s + lm[i].y, 0) / 4;
  let top = 1, bot = 0;
  for (const p of lm) { if (p.y < top) top = p.y; if (p.y > bot) bot = p.y; }
  return { x, y, size: bot - top };
}

/** Tiny greyscale thumbnail, to spot repeated frames (a video re-encoded or captured at a higher rate). */
function fingerprint(ctx: CanvasRenderingContext2D, v: HTMLVideoElement): Uint8ClampedArray {
  ctx.drawImage(v, 0, 0, 32, 18);
  return ctx.getImageData(0, 0, 32, 18).data;
}
function same(a: Uint8ClampedArray, b: Uint8ClampedArray) {
  let d = 0;
  for (let i = 0; i < a.length; i += 4) d += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]);
  // Only near-identical frames count: real footage always has some sensor noise, even when nothing moves.
  return d / (a.length / 2) < 0.08;
}

const waitFor = (el: HTMLElement, ev: string) => new Promise<void>((r) => el.addEventListener(ev, () => r(), { once: true }));

export async function trackVideo(video: HTMLVideoElement, o: Opts): Promise<RawTrack> {
  const { lm } = await loadModel(o.model);
  const w = video.videoWidth, h = video.videoHeight;
  const fpCanvas = document.createElement('canvas');
  fpCanvas.width = 32; fpCanvas.height = 18;
  const fp = fpCanvas.getContext('2d', { willReadFrequently: true })!;
  const raw: { t: number; c: Cand[] }[] = [];
  let prevFp: Uint8ClampedArray | null = null;
  let prev: { x: number; y: number } | null = null;
  let dropped = 0;

  const process = (mediaTime: number) => {
    const f = fingerprint(fp, video);
    if (prevFp && same(prevFp, f)) return; // a repeated frame adds nothing
    prevFp = f;
    lastTs = Math.max(lastTs + 1, Math.round(performance.now()));
    const res = lm.detectForVideo(video, lastTs);
    // Keep everyone the model found; the player is picked once the whole clip has been read.
    const c: Cand[] = res.landmarks.map((l, i) => {
      const wl = res.worldLandmarks[i];
      const img = new Float32Array(33 * 3), world = new Float32Array(33 * 3);
      for (let j = 0; j < 33; j++) {
        img[j * 3] = l[j].x * w; img[j * 3 + 1] = l[j].y * h; img[j * 3 + 2] = l[j].visibility ?? 0;
        world[j * 3] = wl[j].x; world[j * 3 + 1] = wl[j].y; world[j * 3 + 2] = wl[j].z;
      }
      return { img, world, ...centre(l), vis: l.reduce((s, p) => s + (p.visibility ?? 0), 0) / l.length };
    });
    const t = (mediaTime - o.start) * o.timeScale;
    raw.push({ t, c });
    // For the live preview only: the person nearest the one shown last.
    const near = c.length ? c.reduce((p, q) => (prev && Math.hypot(q.x - prev.x, q.y - prev.y) < Math.hypot(p.x - prev.x, p.y - prev.y) ? q : !prev && q.size > p.size ? q : p)) : null;
    if (near) prev = { x: near.x, y: near.y };
    o.onProgress?.((mediaTime - o.start) / (o.end - o.start), near ? { t, img: near.img, world: near.world } : null);
  };

  video.muted = true;
  video.pause();
  video.currentTime = o.start;
  await waitFor(video, 'seeked');

  if ('requestVideoFrameCallback' in HTMLVideoElement.prototype) {
    // Play, and pause on every new frame while the model reads it: no frame is skipped however slow the device.
    await new Promise<void>((resolve, reject) => {
      let last = -1;
      const onFrame = (_now: number, meta: VideoFrameCallbackMetadata) => {
        if (o.signal?.aborted) { video.pause(); reject(new DOMException('Stopped', 'AbortError')); return; }
        video.pause();
        if (meta.mediaTime > last) {
          last = meta.mediaTime;
          try { process(meta.mediaTime); } catch (e) { reject(e); return; }
        }
        if (meta.mediaTime >= o.end || video.ended) { resolve(); return; }
        video.requestVideoFrameCallback(onFrame);
        video.play().catch(reject);
      };
      video.requestVideoFrameCallback(onFrame);
      video.addEventListener('ended', () => resolve(), { once: true });
      video.play().catch(reject);
    });
  } else {
    // Older browsers: step through the clip by seeking. Slower, and assumes 30 frames a second.
    for (let t = o.start; t <= o.end; t += 1 / 30) {
      if (o.signal?.aborted) throw new DOMException('Stopped', 'AbortError');
      video.currentTime = t;
      await waitFor(video, 'seeked');
      process(t);
    }
  }

  const pickT = o.pick ? (o.pick.t - o.start) * o.timeScale : 0;
  const { chosen, crowd } = selectPlayer(raw.map((r) => r.c), raw.map((r) => r.t), o.pick ? { ...o.pick, t: pickT } : undefined);
  const frames: RawFrame[] = raw.map((r, i) => ({ t: r.t, img: chosen[i]?.img ?? null, world: chosen[i]?.world ?? null }));

  // Frame rate of real time: the most common gap between frames, after slow-motion correction. A slow-motion
  // file plays back slower than it was filmed (240 fps shown at 30 fps); then each video second is 30/240 real seconds.
  const gaps: number[] = [];
  for (let i = 1; i < frames.length; i++) gaps.push(frames[i].t - frames[i - 1].t);
  gaps.sort((a, b) => a - b);
  let step = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 1 / 30;
  const fileFps = 1 / (step / o.timeScale);
  let scale = o.timeScale;
  if (o.captureFps && fileFps < 0.9 * o.captureFps) {
    const slow = fileFps / o.captureFps;
    scale *= slow;
    for (const f of frames) f.t *= slow;
    for (let i = 0; i < gaps.length; i++) gaps[i] *= slow;
    step *= slow;
  }
  for (const g of gaps) if (g > 1.6 * step) dropped += Math.round(g / step) - 1;
  // Put frames on an even time grid so the filters see a steady sample rate.
  const fps = 1 / step;
  const even: RawFrame[] = [];
  let k = 0;
  const n = frames.length ? Math.round((frames[frames.length - 1].t - frames[0].t) * fps) + 1 : 0;
  for (let i = 0; i < n; i++) {
    const t = frames[0].t + i / fps;
    while (k < frames.length - 1 && Math.abs(frames[k + 1].t - t) <= Math.abs(frames[k].t - t)) k++;
    even.push(Math.abs(frames[k].t - t) < 0.6 / fps ? { ...frames[k], t: i / fps } : { t: i / fps, img: null, world: null });
  }
  const t0 = frames.length ? o.start + frames[0].t / scale : o.start;
  return { frames: even, w, h, fps, dropped, crowd, video: { t0, scale } };
}
