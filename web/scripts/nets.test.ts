// Net analyser checks. Simulated players with known key moments and angles are turned into pose tracks
// (with pixel noise) and run through the analysis; the answers must come back within tolerance.
// This tests the measurement maths, event detection and camera-angle logic, not the pose model itself.
// Run: node --experimental-strip-types scripts/nets.test.ts
import assert from 'node:assert/strict';
import { analyse } from '../src/nets/core/analyse.ts';
import { fillGaps, lowpass } from '../src/nets/core/signal.ts';
import { youTubeId } from '../src/nets/youtube.ts';
import { selectPlayer, type Cand } from '../src/nets/core/select.ts';
import { LM, N_LM } from '../src/nets/core/types.ts';
import type { RawFrame, RawTrack } from '../src/nets/core/types.ts';

type V3 = [number, number, number];
const H = 1.85;
const L = { shin: 0.246 * H, thigh: 0.245 * H, trunk: 0.288 * H, neck: 0.1 * H, upper: 0.186 * H, fore: 0.146 * H, ankle: 0.039 * H };
const lerp = (a: number, b: number, u: number) => a + (b - a) * Math.max(0, Math.min(1, u));
const rad = (d: number) => (d * Math.PI) / 180;

let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());

/** Knee position for a two-link leg from hip to ankle in the x–y plane (y up), knee bending forward (+dir). */
function knee(hip: [number, number], ank: [number, number], dir: number): [number, number] {
  const dx = hip[0] - ank[0], dy = hip[1] - ank[1];
  let d = Math.hypot(dx, dy);
  d = Math.min(d, L.shin + L.thigh - 1e-6);
  const a = (L.shin * L.shin - L.thigh * L.thigh + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, L.shin * L.shin - a * a));
  const ux = dx / d, uy = dy / d;
  const px = ank[0] + a * ux, py = ank[1] + a * uy;
  // two solutions; pick the one ahead in the direction of travel
  const k1: [number, number] = [px - h * uy, py + h * ux], k2: [number, number] = [px + h * uy, py - h * ux];
  return (k1[0] - k2[0]) * dir > 0 ? k1 : k2;
}
/** Hip height that gives the wanted knee angle for a given horizontal hip–ankle distance. */
function hipHeight(kneeDeg: number, dx: number, ankY: number) {
  const d = Math.sqrt(L.shin ** 2 + L.thigh ** 2 - 2 * L.shin * L.thigh * Math.cos(rad(kneeDeg)));
  return ankY + Math.sqrt(Math.max(0.01, d * d - dx * dx));
}

type Pose = Partial<Record<number, V3>>;
function toTrack(poses: Pose[], fps: number, project: (p: V3) => [number, number], noise = 1.5, w = 1920, h = 1080): RawTrack {
  const frames: RawFrame[] = poses.map((p, i) => {
    const img = new Float32Array(N_LM * 3), world = new Float32Array(N_LM * 3);
    const hip = p[LM.lHip]!, hip2 = p[LM.rHip]!;
    const c: V3 = [(hip[0] + hip2[0]) / 2, (hip[1] + hip2[1]) / 2, (hip[2] + hip2[2]) / 2];
    for (let j = 0; j < N_LM; j++) {
      const q = p[j];
      if (!q) { img[j * 3 + 2] = 0; continue; }
      const [x, y] = project(q);
      img[j * 3] = x + gauss() * noise; img[j * 3 + 1] = y + gauss() * noise; img[j * 3 + 2] = 0.95;
      // world: hip-centred, y down, z away from camera (as MediaPipe gives it)
      world[j * 3] = q[0] - c[0]; world[j * 3 + 1] = -(q[1] - c[1]); world[j * 3 + 2] = q[2] - c[2];
    }
    return { t: i / fps, img, world };
  });
  return { frames, w, h, fps, dropped: 0 };
}

/** A right-arm bowler, seen side-on (camera looks along +z, bowler runs to +x). Times in seconds. */
function bowler(fps: number, opt: { tB: number; tF: number; tR: number; stride: number; kneeF: number; kneeMin: number; kneeR: number; leanF: number; leanR: number }) {
  const { tB, tF, tR } = opt;
  const xB = 0, xF = opt.stride * H;
  const poses: Pose[] = [];
  const T = tR + 0.7;
  for (let i = 0; i * (1 / fps) <= T; i++) {
    const t = i / fps;
    const p: Pose = {};
    // ankles
    const back: [number, number] = t < tB ? [xB - 6 * (tB - t), L.ankle + 0.12 * H * Math.min(1, (tB - t) / 0.12)]
      : t <= tR + 0.08 ? [xB, L.ankle] : [xB + 4 * (t - tR - 0.08), L.ankle + 0.4 * (t - tR - 0.08)];
    const front: [number, number] = t < tF ? [xF - 6 * (tF - t), L.ankle + 0.15 * H * Math.min(1, (tF - t) / 0.15)] : [xF, L.ankle];
    // hips
    const hx = t < tB ? xB + 0.15 + 5 * (t - tB) : t < tR ? lerp(xB + 0.15, xF - 0.1, (t - tB) / (tR - tB)) : xF - 0.1 + 1.0 * (t - tR);
    let kAng: number;
    if (t < tF) kAng = 150;
    else if (t < tF + 0.06) kAng = lerp(opt.kneeF, opt.kneeMin, (t - tF) / 0.06);
    else kAng = lerp(opt.kneeMin, opt.kneeR, (t - tF - 0.06) / (tR - tF - 0.06));
    const hy = t < tF ? 0.53 * H : hipHeight(kAng, hx - front[0], front[1]);
    const lean = rad(t < tF ? opt.leanF : lerp(opt.leanF, opt.leanR, (t - tF) / (tR - tF)));
    const sc: [number, number] = [hx + L.trunk * Math.sin(lean), hy + L.trunk * Math.cos(lean)];
    const nose: [number, number] = [sc[0] + L.neck * Math.sin(lean), sc[1] + L.neck * Math.cos(lean)];
    // A real leg cannot stretch past its length: pull an ankle in if the hip is out of reach.
    const reach = (an: [number, number]): [number, number] => {
      const dx = an[0] - hx, dy = an[1] - hy, d = Math.hypot(dx, dy), r = L.shin + L.thigh - 0.005;
      return d <= r ? an : [hx + (dx * r) / d, hy + (dy * r) / d];
    };
    const kf = knee([hx, hy], reach(front), 1), kb = knee([hx, hy], reach(back), 1);
    // bowling (right) arm: angle from vertical, 0 at release; front (left) arm high at landing then pulls down
    const a = rad(Math.max(-180, Math.min(140, (t - tR) * 1600)));
    const arm = L.upper + L.fore;
    const rs: [number, number] = [sc[0] - 0.02, sc[1]], ls: [number, number] = [sc[0] + 0.02, sc[1]];
    const rw: [number, number] = [rs[0] + arm * Math.sin(a), rs[1] + arm * Math.cos(a)];
    const fa = rad(t < tF ? 20 : Math.min(170, 20 + (t - tF) * 900));
    const lw: [number, number] = [ls[0] + arm * Math.sin(fa), ls[1] + arm * Math.cos(fa)];
    const put = (j: number, q: [number, number], z = 0) => { p[j] = [q[0], q[1], z]; };
    put(LM.lHip, [hx + 0.02, hy], -0.08); put(LM.rHip, [hx - 0.02, hy], 0.08);
    put(LM.lSh, ls, -0.1); put(LM.rSh, rs, 0.1);
    put(LM.lKnee, kf, -0.08); put(LM.rKnee, kb, 0.08);
    put(LM.lAnk, reach(front), -0.08); put(LM.rAnk, reach(back), 0.08);
    put(LM.lHeel, [front[0] - 0.05, front[1] - 0.03], -0.08); put(LM.rHeel, [back[0] - 0.05, back[1] - 0.03], 0.08);
    put(LM.lToe, [front[0] + 0.15, front[1] - 0.06], -0.08); put(LM.rToe, [back[0] + 0.15, back[1] - 0.06], 0.08);
    put(LM.lWr, lw, -0.1); put(LM.rWr, rw, 0.1);
    put(LM.lEl, [(ls[0] + lw[0]) / 2, (ls[1] + lw[1]) / 2], -0.1); put(LM.rEl, [(rs[0] + rw[0]) / 2, (rs[1] + rw[1]) / 2], 0.1);
    put(LM.nose, nose); put(LM.lEar, [nose[0] - 0.08, nose[1] - 0.02], -0.07); put(LM.rEar, [nose[0] - 0.08, nose[1] - 0.02], 0.07);
    put(LM.lEye, [nose[0] - 0.01, nose[1] + 0.03], -0.03); put(LM.rEye, [nose[0] - 0.01, nose[1] + 0.03], 0.03);
    poses.push(p);
  }
  const S = 300; // px per metre
  return toTrack(poses, fps, ([x, y]) => [400 + S * x, 1000 - S * y]);
}

// --- Signal basics ---------------------------------------------------------------------------------
{
  const g = fillGaps(Float64Array.from([1, NaN, NaN, 4, NaN, NaN, NaN, NaN, 9]), 2);
  assert.deepEqual(Array.from(g.slice(0, 4)), [1, 2, 3, 4]);
  assert.ok(Number.isNaN(g[5]), 'long gaps stay open');
  // A 2 Hz sine filtered at 8 Hz keeps its shape with no lag.
  const fs = 120, x = Float64Array.from({ length: 240 }, (_, i) => Math.sin(2 * Math.PI * 2 * (i / fs)));
  const y = lowpass(x, 8, fs);
  for (let i = 20; i < 220; i++) assert.ok(Math.abs(y[i] - x[i]) < 0.02, `filter keeps a slow signal at ${i}`);
  // Noise at 40 Hz is removed.
  const z = Float64Array.from(x, (v, i) => v + 0.3 * Math.sin(2 * Math.PI * 40 * (i / fs)));
  const zf = lowpass(z, 8, fs);
  for (let i = 20; i < 220; i++) assert.ok(Math.abs(zf[i] - x[i]) < 0.03, `filter removes fast noise at ${i}`);
}

// --- Bowling, side-on, at three frame rates ------------------------------------------------------------
for (const fps of [240, 120, 60, 30]) {
  const spec = { tB: 1.6, tF: 1.8, tR: 1.93, stride: 0.8, kneeF: 165, kneeMin: 150, kneeR: 170, leanF: 5, leanR: 40 };
  const { analysis: a } = analyse(bowler(fps, spec), { role: 'bowl', heightM: H });
  const tag = `bowling @${fps}fps`;
  assert.equal(a.hand, 'R', `${tag}: bowling arm`);
  assert.equal(a.view, 'side', `${tag}: camera angle`);
  assert.equal(a.reps.length, 1, `${tag}: one delivery`);
  const r = a.reps[0];
  const ev = (k: string) => r.events.find((e) => e.key === k);
  const tol = 1.5 / fps + 0.012;
  assert.ok(ev('br') && Math.abs(ev('br')!.t - spec.tR) <= tol + 0.01, `${tag}: release at ${ev('br')?.t}`);
  assert.ok(ev('ffc') && Math.abs(ev('ffc')!.t - spec.tF) <= tol + 0.02, `${tag}: front-foot contact at ${ev('ffc')?.t}`);
  assert.ok(ev('bfc') && Math.abs(ev('bfc')!.t - spec.tB) <= tol + 0.02, `${tag}: back-foot contact at ${ev('bfc')?.t}`);
  const m = (k: string) => r.metrics.find((x) => x.key === k)?.value ?? NaN;
  const near = (k: string, want: number, d: number) => assert.ok(Math.abs(m(k) - want) <= d, `${tag}: ${k} = ${m(k).toFixed(3)}, want ${want} ± ${d}`);
  const slack = fps >= 120 ? 1 : fps >= 60 ? 1.6 : 3;
  near('stride', 0.8, 0.04 * slack);
  near('kneeFFC', 165, 5 * slack);
  near('kneeBR', 170, 5 * slack);
  if (fps >= 60) near('kneeFlex', 15, 5 * slack);
  near('trunkFlex', 35, 6 * slack);
  // Wrist straight up at release: hip height + trunk at 40° lean + arm length is about 1.06 × height.
  near('releaseH', 1.06, 0.03 * slack);
  if (fps >= 60) near('runup', 5 / H, 0.6);
}

// --- Bowling from behind: mixed action must be flagged --------------------------------------------------
{
  const fps = 120, tB = 1.6, tF = 1.8, tR = 1.93;
  const poses: Pose[] = [];
  const W = 0.36, Wh = 0.3;
  for (let i = 0; i / fps <= tR + 0.6; i++) {
    const t = i / fps;
    // run away from the camera along +z, slowing in the delivery stride
    const z = t < tB ? 6 * (t - tB) : t < tR ? lerp(0, 1.3, (t - tB) / (tR - tB)) : 1.3 + 0.8 * (t - tR);
    // shoulder openness: 20° at BFC, turning back to -20° (40° counter-rotation), then opening to 100° at release
    const os = t < tB ? 20 : t < tB + 0.1 ? lerp(20, -20, (t - tB) / 0.1) : lerp(-20, 100, (t - tB - 0.1) / (tR - tB - 0.1));
    const oh = t < tB ? 60 : lerp(60, 110, (t - tB) / (tR - tB));
    const p: Pose = {};
    const ring = (deg: number, w: number, y: number, frontJ: number, backJ: number) => {
      const ux = -w * Math.sin(rad(deg)), uz = w * Math.cos(rad(deg));
      p[frontJ] = [ux / 2, y, z + uz / 2]; p[backJ] = [-ux / 2, y, z - uz / 2];
    };
    ring(os, W, 1.5, LM.lSh, LM.rSh);
    ring(oh, Wh, 0.98, LM.lHip, LM.rHip);
    const frontX = t < tF ? 0 : -0.05, backX = 0.12;
    const zF = t < tF ? z + 0.3 : lerp(0, 1.3, (tF - tB) / (tR - tB)) + 0.3, zB = t < tB ? z - 0.2 : -0.2;
    p[LM.lAnk] = [frontX, L.ankle + (t < tF ? 0.2 * Math.min(1, (tF - t) / 0.15) : 0), zF];
    p[LM.rAnk] = [backX, L.ankle + (t < tB ? 0.2 * Math.min(1, (tB - t) / 0.12) : 0), zB];
    p[LM.lHeel] = [frontX, p[LM.lAnk]![1] - 0.03, zF - 0.05]; p[LM.rHeel] = [backX, p[LM.rAnk]![1] - 0.03, zB - 0.05];
    p[LM.lToe] = [frontX, p[LM.lAnk]![1] - 0.06, zF + 0.15]; p[LM.rToe] = [backX, p[LM.rAnk]![1] - 0.06, zB + 0.15];
    p[LM.lKnee] = [frontX, 0.52, (zF + z) / 2]; p[LM.rKnee] = [backX, 0.52, (zB + z) / 2];
    const a = rad(Math.max(-180, Math.min(140, (t - tR) * 1600)));
    const rs = p[LM.rSh]!, ls = p[LM.lSh]!;
    p[LM.rWr] = [rs[0] + 0.15 * Math.sin(a), rs[1] + 0.61 * Math.cos(a), rs[2] - 0.6 * Math.sin(a)];
    p[LM.rEl] = [(rs[0] + p[LM.rWr]![0]) / 2, (rs[1] + p[LM.rWr]![1]) / 2, (rs[2] + p[LM.rWr]![2]) / 2];
    p[LM.lWr] = [ls[0], ls[1] + 0.3, ls[2] + 0.3]; p[LM.lEl] = [ls[0], ls[1] + 0.15, ls[2] + 0.15];
    p[LM.nose] = [0, 1.7, z + 0.1]; p[LM.lEar] = [-0.07, 1.68, z]; p[LM.rEar] = [0.07, 1.68, z];
    p[LM.lEye] = [-0.03, 1.72, z + 0.08]; p[LM.rEye] = [0.03, 1.72, z + 0.08];
    poses.push(p);
  }
  // Perspective camera 14 m behind the crease (well behind the start of the run), 1.4 m high, looking along +z.
  const f = 1400;
  const track = toTrack(poses, fps, ([x, y, z]) => [960 - (f * x) / (z + 14), 600 - (f * (y - 1.4)) / (z + 14)], 1);
  const { analysis: a } = analyse(track, { role: 'bowl' });
  assert.equal(a.view, 'behind', 'behind: camera angle');
  assert.equal(a.hand, 'R', 'behind: bowling arm');
  const r = a.reps[0];
  assert.ok(r, 'behind: delivery found');
  const m = (k: string) => r.metrics.find((x) => x.key === k);
  assert.ok(m('scr') && Math.abs(m('scr')!.value - 40) < 8, `behind: shoulder counter-rotation ${m('scr')?.value}`);
  assert.ok(m('sep') && Math.abs(m('sep')!.value - 40) < 8, `behind: hip–shoulder mismatch ${m('sep')?.value}`);
  assert.ok(a.findings.some((x) => x.id === 'mixed'), 'behind: mixed action is flagged');
  assert.ok(!r.metrics.some((x) => x.key === 'kneeBR'), 'behind: no knee angle from an end-on camera');
}

// --- Batting, side-on: front-foot drive, head over the knee, set in time ---------------------------------
{
  const fps = 120, dirB = -1; // bowler to the left of the picture
  const poses: Pose[] = [];
  const tTrig = 1.0, tStep0 = 1.12, tLand = 1.42, tTop = 1.4, tSwing = 1.62;
  for (let i = 0; i / fps <= 2.3; i++) {
    const t = i / fps;
    const p: Pose = {};
    const backAnk: [number, number] = [0.25 + (t > tTrig ? lerp(0, -0.03, (t - tTrig) / 0.08) * dirB : 0), L.ankle];
    const frontX0 = 0.25 + 0.42 * dirB;
    const step = 0.35 * H * dirB;
    const fx = t < tStep0 ? frontX0 : lerp(frontX0, frontX0 + step, (t - tStep0) / (tLand - tStep0));
    const fy = L.ankle + (t > tStep0 && t < tLand ? 0.06 * Math.sin((Math.PI * (t - tStep0)) / (tLand - tStep0)) : 0);
    const hx = lerp((backAnk[0] + frontX0) / 2, (backAnk[0] + frontX0 + step) / 2 + 0.06 * dirB, (t - tStep0) / (tSwing - tStep0));
    const hy = 0.5 * H;
    const lean = rad(lerp(8, 25, (t - tStep0) / (tSwing - tStep0))) * -dirB; // leaning towards the bowler
    const sc: [number, number] = [hx - L.trunk * Math.sin(lean), hy + L.trunk * Math.cos(lean)];
    const nose: [number, number] = [sc[0] + 0.03 * dirB - L.neck * Math.sin(lean), sc[1] + L.neck * Math.cos(lean)];
    const fk = knee([hx, hy], [fx, fy], dirB), bk = knee([hx, hy], backAnk, dirB);
    // hands: rest near the back hip, lift to the top, then swing down and through
    const rest: [number, number] = [hx - 0.05 * dirB, 0.95];
    const topP: [number, number] = [hx - 0.25 * dirB, 1.45];
    const thru: [number, number] = [hx + 0.55 * dirB, 1.1];
    let hand: [number, number];
    if (t < tTrig + 0.05) hand = rest;
    else if (t < tTop) { const u = (t - tTrig - 0.05) / (tTop - tTrig - 0.05); hand = [lerp(rest[0], topP[0], u), lerp(rest[1], topP[1], u)]; }
    else if (t < tSwing + 0.2) {
      const u = (t - tTop) / (tSwing + 0.2 - tTop), s = (1 - Math.cos(Math.PI * u)) / 2;
      const midP: [number, number] = [hx + 0.15 * dirB, 0.7];
      hand = u < 0.5 ? [lerp(topP[0], midP[0], s * 2), lerp(topP[1], midP[1], s * 2)] : [lerp(midP[0], thru[0], (s - 0.5) * 2), lerp(midP[1], thru[1], (s - 0.5) * 2)];
    } else hand = thru;
    const put = (j: number, q: [number, number], z = 0) => { p[j] = [q[0], q[1], z]; };
    put(LM.lHip, [hx + 0.12, hy], 0.02); put(LM.rHip, [hx - 0.12, hy], -0.02);
    put(LM.lSh, [sc[0] + 0.16, sc[1]], 0.02); put(LM.rSh, [sc[0] - 0.16, sc[1]], -0.02);
    put(LM.lKnee, fk); put(LM.rKnee, bk);
    put(LM.lAnk, [fx, fy]); put(LM.rAnk, backAnk);
    put(LM.lHeel, [fx - 0.04 * dirB, fy - 0.03]); put(LM.rHeel, [backAnk[0] - 0.04 * dirB, backAnk[1] - 0.03]);
    put(LM.lToe, [fx + 0.15, fy - 0.05]); put(LM.rToe, [backAnk[0] + 0.15, backAnk[1] - 0.05]);
    put(LM.lWr, [hand[0] + 0.02, hand[1]]); put(LM.rWr, [hand[0] - 0.02, hand[1] - 0.08]);
    put(LM.lEl, [(hand[0] + sc[0]) / 2 + 0.1, (hand[1] + sc[1]) / 2]); put(LM.rEl, [(hand[0] + sc[0]) / 2 - 0.1, (hand[1] + sc[1]) / 2]);
    put(LM.nose, nose); put(LM.lEar, [nose[0] - 0.08 * dirB, nose[1] + 0.02]); put(LM.rEar, [nose[0] - 0.08 * dirB, nose[1] + 0.02]);
    put(LM.lEye, [nose[0] - 0.02 * dirB, nose[1] + 0.04]); put(LM.rEye, [nose[0] - 0.02 * dirB, nose[1] + 0.04]);
    poses.push(p);
  }
  const S = 320;
  const track = toTrack(poses, fps, ([x, y]) => [960 + S * x, 1000 - S * y]);
  const { analysis: a } = analyse(track, { role: 'bat', hand: 'R', heightM: H });
  assert.equal(a.view, 'side', 'batting: camera angle');
  assert.equal(a.reps.length, 1, `batting: one shot, got ${a.reps.length}`);
  const r = a.reps[0];
  assert.equal(r.kind, 'Front foot', 'batting: front-foot shot');
  const ev = (k: string) => r.events.find((e) => e.key === k);
  assert.ok(ev('land') && Math.abs(ev('land')!.t - tLand) < 0.06, `batting: stride landing at ${ev('land')?.t}`);
  assert.ok(ev('top') && Math.abs(ev('top')!.t - tTop) < 0.04, `batting: top of backlift at ${ev('top')?.t}`);
  const m = (k: string) => r.metrics.find((x) => x.key === k);
  assert.ok(m('stride') && Math.abs(m('stride')!.value - 0.35) < 0.05, `batting: stride ${m('stride')?.value}`);
  assert.ok(m('setSync') && Math.abs(m('setSync')!.value) < 80, `batting: set in time ${m('setSync')?.value}`);
  assert.ok(a.findings.some((f) => f.id === 'set' && f.level === 'good'), 'batting: "set in time" finding');
}

// --- Left-arm bowler, two deliveries in one clip, and a clip with no bowling ---------------------------
{
  const spec = { tB: 1.6, tF: 1.8, tR: 1.93, stride: 0.8, kneeF: 165, kneeMin: 150, kneeR: 170, leanF: 5, leanR: 40 };
  const one = bowler(120, spec);
  // Swap the player's left and right: the same action bowled left-handed.
  const swap = (i: number) => {
    const names = Object.entries(LM) as [string, number][];
    const n = names.find(([, v]) => v === i)?.[0];
    if (!n || !/^[lr][A-Z]/.test(n)) return i;
    return LM[((n[0] === 'l' ? 'r' : 'l') + n.slice(1)) as keyof typeof LM];
  };
  const mirrored: RawTrack = { ...one, frames: one.frames.map((f) => {
    if (!f.img) return f;
    const img = new Float32Array(f.img.length), world = new Float32Array(f.world!.length);
    for (let j = 0; j < N_LM; j++) { const s2 = swap(j); img.set(f.img.subarray(j * 3, j * 3 + 3), s2 * 3); world.set(f.world!.subarray(j * 3, j * 3 + 3), s2 * 3); }
    return { ...f, img, world };
  }) };
  const { analysis: la } = analyse(mirrored, { role: 'bowl' });
  assert.equal(la.hand, 'L', 'left-arm bowler is read as left-arm');
  assert.equal(la.reps.length, 1, 'left-arm: one delivery');

  // Two deliveries back to back, the second with a shorter stride.
  const two = bowler(120, { ...spec, stride: 0.7 });
  const shift = one.frames.length / 120 + 1.0;
  const gap: RawFrame[] = Array.from({ length: 120 }, (_, i) => ({ t: one.frames.length / 120 + i / 120, img: null, world: null }));
  const both: RawTrack = { ...one, frames: [...one.frames, ...gap, ...two.frames.map((f) => ({ ...f, t: f.t + shift }))] };
  const { analysis: ta } = analyse(both, { role: 'bowl' });
  assert.equal(ta.reps.length, 2, `two deliveries found, got ${ta.reps.length}`);
  const st = ta.consistency.find((c) => c.key === 'stride');
  assert.ok(st && Math.abs(st.mean - 0.75) < 0.04 && st.sd > 0.03, `stride spread across deliveries ${st?.mean} ± ${st?.sd}`);

  // A player standing still: nothing to analyse, and the report says so.
  const still: RawTrack = { ...one, frames: one.frames.map((f) => ({ ...f, img: one.frames[0].img, world: one.frames[0].world })) };
  const { analysis: sa } = analyse(still, { role: 'bowl' });
  assert.equal(sa.reps.length, 0, 'no delivery in a still clip');
  assert.equal(sa.quality.grade, 'low', 'still clip is graded low');
}

// --- Following one player among several -------------------------------------------------------------
{
  const mk = (x: number, y: number, size: number): Cand => ({ img: new Float32Array(99), world: new Float32Array(99), x, y, size, vis: 0.9 });
  // A batter walking slowly right, and a bigger umpire standing still nearer the camera.
  const n = 50, t = Array.from({ length: n }, (_, i) => i / 30);
  const cands = t.map((_, i) => [mk(0.8, 0.6, 0.7), mk(0.3 + i * 0.004, 0.5, 0.45)]);
  const marked = selectPlayer(cands, t, { x: 0.45, y: 0.5, t: t[30] });
  assert.ok(marked.chosen.every((c) => c && c.size === 0.45), 'the marked player is followed in every frame');
  assert.ok(marked.crowd > 0.9, 'crowded clip is noticed');
  const auto = selectPlayer(cands, t);
  assert.ok(auto.chosen.every((c) => c && c.size === 0.7), 'without a mark the biggest person is taken');
  // The player leaves the frame for a while: frames go empty instead of jumping to the umpire.
  const gone = t.map((_, i) => (i >= 20 && i < 30 ? [mk(0.8, 0.6, 0.7)] : [mk(0.8, 0.6, 0.7), mk(0.3, 0.5, 0.45)]));
  const g = selectPlayer(gone, t, { x: 0.3, y: 0.5, t: 0 });
  assert.ok(g.chosen.slice(20, 30).every((c) => c === null), 'no jump to someone else');
  assert.ok(g.chosen.slice(30).every((c) => c && c.size === 0.45), 'player picked up again when back');
}

// --- YouTube links ----------------------------------------------------------------------------------
{
  const id = 'dQw4w9WgXcQ';
  assert.deepEqual(youTubeId(`https://www.youtube.com/watch?v=${id}`), { id, start: 0 });
  assert.deepEqual(youTubeId(`https://youtu.be/${id}?t=95`), { id, start: 95 });
  assert.deepEqual(youTubeId(`https://m.youtube.com/watch?v=${id}&t=1m30s`), { id, start: 90 });
  assert.deepEqual(youTubeId(`https://www.youtube.com/shorts/${id}`), { id, start: 0 });
  assert.deepEqual(youTubeId(`https://www.youtube.com/embed/${id}?start=12`), { id, start: 12 });
  assert.equal(youTubeId('https://example.com/watch?v=dQw4w9WgXcQ'), null, 'other sites are refused');
  assert.equal(youTubeId('https://www.youtube.com/watch?v=short'), null, 'bad ids are refused');
  assert.equal(youTubeId('not a link'), null);
}

console.log('net analyser checks passed');
