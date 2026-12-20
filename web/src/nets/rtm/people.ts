// From RTMPose people to the analyser's candidates, and the detect-every-other-frame scheme. These rules copy
// the lab harness (nets-lab/extract.py) exactly, so the browser and the lab give the same tracks.
import type { Cand } from '../core/select.ts';
import type { Box, Pixels, Pose } from './common.ts';

/** Halpe-26 index → BlazePose index. Halpe's head, neck, mid-hip and small toes have no BlazePose slot. */
export const HALPE_TO_BP: Record<number, number> = {
  0: 0, 1: 2, 2: 5, 3: 7, 4: 8, 5: 11, 6: 12, 7: 13, 8: 14, 9: 15, 10: 16,
  11: 23, 12: 24, 13: 25, 14: 26, 15: 27, 16: 28, 24: 29, 25: 30, 20: 31, 21: 32,
};
const MAPPED = Object.values(HALPE_TO_BP);

/** RTMPose scores are not probabilities: about 0.3 is unsure and above 0.6 solid. Squashed to 0–1 for the analyser. */
export const squash = (s: number) => 1 / (1 + Math.exp(-(s - 0.35) * 8));

/**
 * One person in the 33-slot BlazePose layout. Slots Halpe does not have are zero with visibility 0, and
 * `world` is all zeros because RTMPose has no 3D estimate. Centre and size follow engine.ts's MediaPipe rule
 * (mid-shoulders and mid-hips; top-to-bottom span) in 0–1 frame units, over the filled slots only, so the
 * empty slots at (0, 0) do not stretch the size; `vis` is likewise the mean over the filled slots.
 */
export function toCand(p: Pose, w: number, h: number): Cand {
  const img = new Float32Array(33 * 3);
  for (const [hi, bi] of Object.entries(HALPE_TO_BP)) {
    const j = Number(hi);
    img[bi * 3] = p.kp[j * 2]; img[bi * 3 + 1] = p.kp[j * 2 + 1]; img[bi * 3 + 2] = squash(p.score[j]);
  }
  let top = Infinity, bot = -Infinity, vis = 0;
  for (const b of MAPPED) { const y = img[b * 3 + 1] / h; if (y < top) top = y; if (y > bot) bot = y; vis += img[b * 3 + 2]; }
  const hub = [11, 12, 23, 24];
  return {
    img, world: new Float32Array(33 * 3),
    x: hub.reduce((s, i) => s + img[i * 3], 0) / 4 / w,
    y: hub.reduce((s, i) => s + img[i * 3 + 1], 0) / 4 / h,
    size: bot - top, vis: vis / MAPPED.length,
  };
}

/**
 * Boxes for the next frame from this frame's people: the span of joints scoring above 0.3 (at least four of
 * them), grown by 15% of each side plus 4 px and kept inside the frame. Score 1, since nothing ranks them.
 */
export function growBoxes(poses: Pose[], w: number, h: number): Box[] {
  const out: Box[] = [];
  for (const p of poses) {
    let n = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let j = 0; j < p.score.length; j++) {
      if (!(p.score[j] > 0.3)) continue;
      const x = p.kp[j * 2], y = p.kp[j * 2 + 1];
      n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    if (n < 4) continue;
    const mx = 0.15 * (x1 - x0) + 4, my = 0.15 * (y1 - y0) + 4;
    out.push([Math.max(0, x0 - mx), Math.max(0, y0 - my), Math.min(w, x1 + mx), Math.min(h, y1 + my), 1]);
  }
  return out;
}

/**
 * Detection is the slow half, and people move little between frames, so the detector runs on every
 * `every`-th frame (and whenever the last frame left no boxes); in between, each person's box comes from
 * where their joints were a frame earlier. Call reset() at a camera cut or a new clip.
 */
export function createTracker(
  detect: (px: Pixels) => Promise<Box[]>,
  pose: (px: Pixels, boxes: Box[]) => Promise<Pose[]>,
  every = 2,
) {
  let i = 0;
  let boxes: Box[] | null = null;
  return {
    async step(px: Pixels): Promise<Pose[]> {
      const use = !boxes || !boxes.length || i % every === 0 ? await detect(px) : boxes;
      i++;
      if (!use.length) { boxes = null; return []; }
      const poses = await pose(px, use);
      const next = growBoxes(poses, px.width, px.height);
      boxes = next.length ? next : null;
      return poses;
    },
    reset() { i = 0; boxes = null; },
  };
}
