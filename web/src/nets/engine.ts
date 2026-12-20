// Runs the pose model over a video in the browser. Nothing is uploaded: the model files come from this
// site, and the video is read frame by frame on the player's own device.
import type { PoseLandmarker } from '@mediapipe/tasks-vision';
import type { RawFrame } from './core/types';
import type { Cand } from './core/select';
import type { Seen } from './core/session';
import { createPoseEngine, type PoseEngine } from './rtm/pipeline';

/**
 * rtm: YOLOX person detector + RTMPose on each person (the default; finds small and distant players).
 * heavy / full: MediaPipe Pose Landmarker, which has a 3D estimate but misses players far from the camera.
 */
export type ModelKind = 'rtm' | 'heavy' | 'full';
export const MODEL_SIZE: Record<ModelKind, string> = { rtm: '76 MB', heavy: '30 MB', full: '9 MB' };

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

type MediaPipeKind = Exclude<ModelKind, 'rtm'>;
let loaded: { kind: MediaPipeKind; lm: PoseLandmarker; gpu: boolean } | null = null;
let lastTs = 0;
/** Only one engine is kept in memory at a time: phones have little to spare. */
let rtm: PoseEngine | null = null;

function rtmEngine(): PoseEngine {
  loaded?.lm.close();
  loaded = null;
  rtm ??= createPoseEngine({ modelBase: base(), preferWebGPU: true });
  return rtm;
}

export async function loadModel(kind: MediaPipeKind): Promise<{ lm: PoseLandmarker; gpu: boolean }> {
  if (loaded?.kind === kind) return loaded;
  loaded?.lm.close();
  loaded = null;
  rtm?.close();
  rtm = null;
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
  /** Pose engine; YOLOX + RTMPose unless MediaPipe is asked for. */
  model?: ModelKind;
  signal?: AbortSignal;
  /** `picture` is the frame being read when the video element is not the one showing it. */
  onProgress?: (frac: number, frame: RawFrame | null, picture: HTMLCanvasElement | null) => void;
};

/** Pose centre and size from normalised landmarks, for following the same player across frames. */
function centre(lm: { x: number; y: number; visibility?: number }[]) {
  const idx = [11, 12, 23, 24];
  const x = idx.reduce((s, i) => s + lm[i].x, 0) / 4, y = idx.reduce((s, i) => s + lm[i].y, 0) / 4;
  let top = 1, bot = 0;
  for (const p of lm) { if (p.y < top) top = p.y; if (p.y > bot) bot = p.y; }
  return { x, y, size: bot - top };
}

/** The current frame: the video itself when it is played, or a canvas each decoded frame is drawn to. */
type Picture = HTMLVideoElement | HTMLCanvasElement;

/** Tiny greyscale thumbnail, to spot repeated frames (a video re-encoded or captured at a higher rate). */
function fingerprint(ctx: CanvasRenderingContext2D, v: Picture): Uint8ClampedArray {
  ctx.drawImage(v, 0, 0, 32, 18);
  return ctx.getImageData(0, 0, 32, 18).data;
}
function same(a: Uint8ClampedArray, b: Uint8ClampedArray) {
  let d = 0;
  for (let i = 0; i < a.length; i += 4) d += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]);
  // Only exact copies are skipped here, to save time. Repeats that differ by compression noise are found
  // later by comparing with the frames around them (repeats() in core/session.ts).
  return d / (a.length / 2) < 0.02;
}
/** How much the picture changed: mean absolute change of the thumbnail's colour values (0–255). A camera cut scores high. */
function cutScore(a: Uint8ClampedArray, b: Uint8ClampedArray) {
  let d = 0;
  for (let i = 0; i < a.length; i += 4) d += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
  return d / ((a.length / 4) * 3);
}

/** Greyscale 96 × 54 copy of the frame, for measuring how the camera moved. */
const GW = 96, GH = 54, REACH = 12;
function grey(ctx: CanvasRenderingContext2D, v: Picture): Float32Array {
  ctx.drawImage(v, 0, 0, GW, GH);
  const d = ctx.getImageData(0, 0, GW, GH).data, g = new Float32Array(GW * GH);
  for (let i = 0; i < g.length; i++) g[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  return g;
}
/**
 * Shift (dx, dy) of the picture from frame a to frame b, within ±12 pixels of the 96 × 54 copy:
 * the one that best lines them up, b(x + dx, y + dy) ≈ a(x, y), by mean absolute difference over the
 * overlap. Positive dx: the background moved right (the camera panned left). No shift wins ties.
 */
function shiftBetween(a: Float32Array, b: Float32Array): [number, number] {
  const cost = (dx: number, dy: number) => {
    let d = 0, n = 0;
    const x0 = Math.max(0, -dx), x1 = Math.min(GW, GW - dx), y0 = Math.max(0, -dy), y1 = Math.min(GH, GH - dy);
    for (let y = y0; y < y1; y++) {
      const ra = y * GW, rb = (y + dy) * GW + dx;
      for (let x = x0; x < x1; x++) d += Math.abs(b[rb + x] - a[ra + x]);
      n += x1 - x0;
    }
    return d / n;
  };
  let best = cost(0, 0), bx = 0, by = 0;
  for (let dy = -REACH; dy <= REACH; dy++) {
    for (let dx = -REACH; dx <= REACH; dx++) {
      if (!dx && !dy) continue;
      const c = cost(dx, dy);
      if (c < best) { best = c; bx = dx; by = dy; }
    }
  }
  if (best <= 0) return [bx, by];
  // Between whole pixels: one pixel here is many in the video, and that rounding would shake every speed.
  const between = (lo: number, hi: number) => { const k = lo + hi - 2 * best; return k > 1e-6 ? Math.max(-0.5, Math.min(0.5, (0.5 * (lo - hi)) / k)) : 0; };
  const sx = Math.abs(bx) < REACH ? between(cost(bx - 1, by), cost(bx + 1, by)) : 0;
  const sy = Math.abs(by) < REACH ? between(cost(bx, by - 1), cost(bx, by + 1)) : 0;
  return [bx + sx, by + sy];
}

const waitFor = (el: HTMLElement, ev: string) => new Promise<void>((r) => el.addEventListener(ev, () => r(), { once: true }));

/**
 * Every frame of the file between two times, decoded directly rather than by playing it. Playing skips frames
 * whenever the browser throttles the tab (in the background, or another window in front); this cannot.
 * Null when the browser has no decoder for the file, and then the video is played instead.
 */
async function openFrames(url: string, start: number, end: number) {
  if (typeof VideoDecoder === 'undefined') return null;
  try {
    const { Input, BlobSource, VideoSampleSink, ALL_FORMATS } = await import('mediabunny');
    const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(await (await fetch(url)).blob()) });
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) return null;
    return new VideoSampleSink(track).samples(start, end + 1e-3);
  } catch { return null; }
}

export async function trackVideo(video: HTMLVideoElement, o: Opts): Promise<{ seen: Seen[]; w: number; h: number }> {
  const model = o.model ?? 'rtm';
  const w = video.videoWidth, h = video.videoHeight;
  const frames = await openFrames(video.currentSrc || video.src, o.start, o.end);
  const still = document.createElement('canvas');
  let pic: Picture = video;
  if (frames) { still.width = w; still.height = h; pic = still; }
  let find: () => Promise<Cand[]>;
  if (model === 'rtm') {
    const eng = rtmEngine();
    eng.reset();
    find = () => eng.detect(pic, w, h);
  } else {
    const { lm } = await loadModel(model);
    find = async () => {
      lastTs = Math.max(lastTs + 1, Math.round(performance.now()));
      const res = lm.detectForVideo(pic, lastTs);
      return res.landmarks.map((l, i) => {
        const wl = res.worldLandmarks[i];
        const img = new Float32Array(33 * 3), world = new Float32Array(33 * 3);
        for (let j = 0; j < 33; j++) {
          img[j * 3] = l[j].x * w; img[j * 3 + 1] = l[j].y * h; img[j * 3 + 2] = l[j].visibility ?? 0;
          world[j * 3] = wl[j].x; world[j * 3 + 1] = wl[j].y; world[j * 3 + 2] = wl[j].z;
        }
        return { img, world, ...centre(l), vis: l.reduce((s, p) => s + (p.visibility ?? 0), 0) / l.length };
      });
    };
  }
  const fpCanvas = document.createElement('canvas');
  fpCanvas.width = 32; fpCanvas.height = 18;
  const fp = fpCanvas.getContext('2d', { willReadFrequently: true })!;
  const gCanvas = document.createElement('canvas');
  gCanvas.width = GW; gCanvas.height = GH;
  const gc = gCanvas.getContext('2d', { willReadFrequently: true })!;
  const raw: Seen[] = [];
  let prevFp: Uint8ClampedArray | null = null;
  let prevGrey: Float32Array | null = null;
  // Camera offset summed over every decoded frame, repeated ones included, in source pixels.
  let camX = 0, camY = 0;
  let prev: { x: number; y: number } | null = null;

  const process = async (mediaTime: number) => {
    const g = grey(gc, pic);
    if (prevGrey) {
      const [dx, dy] = shiftBetween(prevGrey, g);
      camX += (dx * w) / GW; camY += (dy * h) / GH;
    }
    prevGrey = g;
    const f = fingerprint(fp, pic);
    if (prevFp && same(prevFp, f)) return; // a repeated frame adds nothing
    const cut = prevFp ? cutScore(prevFp, f) : 0;
    prevFp = f;
    // Keep everyone the model found; the player is picked once the whole clip has been read.
    const c = await find();
    const t = (mediaTime - o.start) * o.timeScale;
    raw.push({ t, c, cam: [camX, camY], cut });
    // For the live preview only: the person nearest the one shown last.
    const near = c.length ? c.reduce((p, q) => (prev && Math.hypot(q.x - prev.x, q.y - prev.y) < Math.hypot(p.x - prev.x, p.y - prev.y) ? q : !prev && q.size > p.size ? q : p)) : null;
    if (near) prev = { x: near.x, y: near.y };
    o.onProgress?.((mediaTime - o.start) / (o.end - o.start), near ? { t, img: near.img, world: near.world } : null, frames ? still : null);
  };

  if (frames) {
    video.pause();
    const ctx = still.getContext('2d', { willReadFrequently: model === 'rtm' })!;
    let breath = performance.now();
    for await (const s of frames) {
      try {
        if (o.signal?.aborted) throw new DOMException('Stopped', 'AbortError');
        s.draw(ctx, 0, 0, w, h);
        await process(s.timestamp);
      } finally { s.close(); }
      // Let the page draw and take clicks now and then.
      if (performance.now() - breath > 50) { await new Promise((r) => setTimeout(r)); breath = performance.now(); }
    }
    return { seen: raw, w, h };
  }

  video.muted = true;
  video.pause();
  video.currentTime = o.start;
  await waitFor(video, 'seeked');

  if ('requestVideoFrameCallback' in HTMLVideoElement.prototype) {
    // Play, and pause on every new frame while the model reads it: no frame is skipped however slow the device.
    await new Promise<void>((resolve, reject) => {
      let last = -1, finished = false;
      let busy: Promise<void> = Promise.resolve();
      const finish = () => { if (!finished) { finished = true; busy.then(() => resolve(), reject); } };
      const onFrame = async (_now: number, meta: VideoFrameCallbackMetadata) => {
        if (finished) return;
        if (o.signal?.aborted) { video.pause(); finished = true; reject(new DOMException('Stopped', 'AbortError')); return; }
        video.pause();
        if (meta.mediaTime > last) {
          last = meta.mediaTime;
          busy = process(meta.mediaTime);
          try { await busy; } catch (e) { finished = true; reject(e); return; }
        }
        if (finished) return;
        if (o.signal?.aborted) { finished = true; reject(new DOMException('Stopped', 'AbortError')); return; }
        if (meta.mediaTime >= o.end || video.ended) { finish(); return; }
        video.requestVideoFrameCallback(onFrame);
        video.play().catch(reject);
      };
      video.requestVideoFrameCallback(onFrame);
      video.addEventListener('ended', finish, { once: true });
      video.play().catch(reject);
    });
  } else {
    // Older browsers: step through the clip by seeking. Slower, and assumes 30 frames a second.
    for (let t = o.start; t <= o.end; t += 1 / 30) {
      if (o.signal?.aborted) throw new DOMException('Stopped', 'AbortError');
      video.currentTime = t;
      await waitFor(video, 'seeked');
      await process(t);
    }
  }

  // Played back with the tab in the background, most frames never arrive: say so rather than analyse the rest.
  const gaps = raw.slice(1).map((r, i) => r.t - raw[i].t);
  if (gaps.length && gaps.filter((g) => g > 0.2 * o.timeScale).length > 0.1 * gaps.length) throw new Error('The browser skipped frames while reading the video. Keep this tab in front while it runs, and try again.');
  return { seen: raw, w, h };
}
