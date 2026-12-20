// Pose models often mix up the player's left and right limbs when the player is side-on to the camera or
// facing away: the "left" wrist jumps to where the right one was a frame ago and back again. A real limb
// cannot jump, so each frame's left/right arm and leg are checked against the previous frame and swapped
// back when swapping makes the movement continuous. Arms and legs are checked separately, because a model
// often gets one right and the other wrong.
import { LM, N_LM } from './types.ts';
import type { RawFrame } from './types.ts';

const ARM: [number, number][] = [[LM.lSh, LM.rSh], [LM.lEl, LM.rEl], [LM.lWr, LM.rWr], [17, 18], [19, 20], [21, 22]];
const LEG: [number, number][] = [[LM.lHip, LM.rHip], [LM.lKnee, LM.rKnee], [LM.lAnk, LM.rAnk], [LM.lHeel, LM.rHeel], [LM.lToe, LM.rToe]];
const MIN_VIS = 0.35;

/** Sum of distances from this frame's chain to the previous one, straight and swapped. */
function costs(cur: Float32Array, prev: Float32Array, chain: [number, number][]) {
  let straight = 0, swapped = 0, n = 0;
  const d = (a: number, b: number) => Math.hypot(cur[a * 3] - prev[b * 3], cur[a * 3 + 1] - prev[b * 3 + 1]);
  for (const [l, r] of chain) {
    if (cur[l * 3 + 2] < MIN_VIS || cur[r * 3 + 2] < MIN_VIS || prev[l * 3 + 2] < MIN_VIS || prev[r * 3 + 2] < MIN_VIS) continue;
    straight += d(l, l) + d(r, r);
    swapped += d(l, r) + d(r, l);
    n++;
  }
  return { straight, swapped, n };
}

function swapChain(img: Float32Array, chain: [number, number][], world: Float32Array | null) {
  for (const [l, r] of chain) for (let c = 0; c < 3; c++) {
    const t = img[l * 3 + c]; img[l * 3 + c] = img[r * 3 + c]; img[r * 3 + c] = t;
    if (world) { const u = world[l * 3 + c]; world[l * 3 + c] = world[r * 3 + c]; world[r * 3 + c] = u; }
  }
}

/**
 * Returns copies of the frames with left/right flips undone, and how many chains were swapped.
 * A swap needs to cut the frame-to-frame movement by more than 40%, so ordinary crossing legs in a stride
 * (where both readings are close) are left alone.
 */
export function fixSwaps(frames: RawFrame[]): { frames: RawFrame[]; swapped: number } {
  let prev: Float32Array | null = null;
  let swapped = 0;
  const out = frames.map((f) => {
    if (!f.img) { return f; }
    const img = Float32Array.from(f.img);
    const world = f.world ? Float32Array.from(f.world) : null;
    if (prev) for (const chain of [ARM, LEG]) {
      const c = costs(img, prev, chain);
      if (c.n >= 2 && c.swapped < 0.6 * c.straight) { swapChain(img, chain, world); swapped++; }
    }
    prev = img.length === N_LM * 3 ? img : null;
    return { ...f, img, world };
  });
  return { frames: out, swapped };
}
