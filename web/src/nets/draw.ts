// Draws the tracked skeleton over the video, with the angles that matter for the moment shown.
import { angle, J, Kin } from './core/kin';
import { LM, type RawFrame, type Role, type Side } from './core/types';

const BONES: [number, number][] = [
  [LM.lSh, LM.rSh], [LM.lHip, LM.rHip], [LM.lSh, LM.lHip], [LM.rSh, LM.rHip],
  [LM.lSh, LM.lEl], [LM.lEl, LM.lWr], [LM.rSh, LM.rEl], [LM.rEl, LM.rWr],
  [LM.lHip, LM.lKnee], [LM.lKnee, LM.lAnk], [LM.rHip, LM.rKnee], [LM.rKnee, LM.rAnk],
  [LM.lAnk, LM.lHeel], [LM.lHeel, LM.lToe], [LM.lAnk, LM.lToe], [LM.rAnk, LM.rHeel], [LM.rHeel, LM.rToe], [LM.rAnk, LM.rToe],
];

/** Colours that read on any footage: the player's left side cool, right side warm. */
const LEFT = '#4FC3F7', RIGHT = '#FFB74D', MID = '#E8EADF';
const sideOf = (a: number, b: number) => {
  const l = (j: number) => [LM.lSh, LM.lEl, LM.lWr, LM.lHip, LM.lKnee, LM.lAnk, LM.lHeel, LM.lToe].includes(j as never);
  const r = (j: number) => [LM.rSh, LM.rEl, LM.rWr, LM.rHip, LM.rKnee, LM.rAnk, LM.rHeel, LM.rToe].includes(j as never);
  return l(a) && l(b) ? LEFT : r(a) && r(b) ? RIGHT : MID;
};

type Pts = { x: (j: number) => number; y: (j: number) => number; ok: (j: number) => boolean };

function fromKin(k: Kin, i: number): Pts {
  return { x: (j) => k.X[j][i], y: (j) => k.Y[j][i], ok: (j) => k.ok(j, i) };
}
export function fromRaw(f: RawFrame): Pts | null {
  const im = f.img;
  if (!im) return null;
  return { x: (j) => im[j * 3], y: (j) => im[j * 3 + 1], ok: (j) => im[j * 3 + 2] > 0.35 };
}

/** Draw a skeleton in video pixel coordinates onto a canvas that covers the video at scale s. */
export function drawSkeleton(ctx: CanvasRenderingContext2D, p: Pts, s: number, dim = false) {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.globalAlpha = dim ? 0.55 : 0.95;
  for (const [a, b] of BONES) {
    if (!p.ok(a) || !p.ok(b)) continue;
    ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.moveTo(p.x(a) * s, p.y(a) * s); ctx.lineTo(p.x(b) * s, p.y(b) * s); ctx.stroke();
    ctx.strokeStyle = sideOf(a, b); ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(p.x(a) * s, p.y(a) * s); ctx.lineTo(p.x(b) * s, p.y(b) * s); ctx.stroke();
  }
  if (p.ok(LM.nose)) {
    ctx.fillStyle = MID; ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(p.x(LM.nose) * s, p.y(LM.nose) * s, 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  }
  ctx.restore();
}

function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number) {
  ctx.save();
  ctx.font = '600 13px "IBM Plex Mono", ui-monospace, monospace';
  const w = ctx.measureText(text).width + 10;
  ctx.fillStyle = 'rgba(10,16,13,.82)';
  ctx.fillRect(x + 8, y - 10, w, 20);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(text, x + 13, y + 5);
  ctx.restore();
}

/** The skeleton for frame i, with the knee and trunk angles that matter for this role. */
export function drawFrame(ctx: CanvasRenderingContext2D, k: Kin, i: number, s: number, role: Role, front: Side) {
  const p = fromKin(k, i);
  drawSkeleton(ctx, p, s);
  const f = J(front);
  const kn = angle(k, f.hip, f.knee, f.ank, i);
  if (Number.isFinite(kn)) label(ctx, `knee ${Math.round(kn)}°`, k.X[f.knee][i] * s, k.Y[f.knee][i] * s);
  if (role === 'bat') {
    const hx = (k.X[LM.lWr][i] + k.X[LM.rWr][i]) / 2, hy = (k.Y[LM.lWr][i] + k.Y[LM.rWr][i]) / 2;
    if (Number.isFinite(hx)) { ctx.fillStyle = '#FFF176'; ctx.beginPath(); ctx.arc(hx * s, hy * s, 6, 0, Math.PI * 2); ctx.fill(); }
  }
}

/** Trail of a joint over the last `span` seconds, e.g. the bowling hand or the batter's hands. */
export function drawTrail(ctx: CanvasRenderingContext2D, k: Kin, i: number, s: number, joints: number[], span = 0.4, colour = '#FFF176') {
  const from = k.at(k.t[i] - span);
  ctx.save();
  ctx.lineWidth = 2.5;
  ctx.lineCap = 'round';
  ctx.strokeStyle = colour;
  let last: [number, number] | null = null;
  for (let n = from; n <= i; n++) {
    let x = 0, y = 0, c = 0;
    for (const j of joints) if (k.ok(j, n)) { x += k.X[j][n]; y += k.Y[j][n]; c++; }
    if (!c) { last = null; continue; }
    x /= c; y /= c;
    if (last) {
      ctx.globalAlpha = 0.2 + (0.75 * (n - from)) / Math.max(1, i - from); // older points fade
      ctx.beginPath(); ctx.moveTo(last[0] * s, last[1] * s); ctx.lineTo(x * s, y * s); ctx.stroke();
    }
    last = [x, y];
  }
  ctx.restore();
}
