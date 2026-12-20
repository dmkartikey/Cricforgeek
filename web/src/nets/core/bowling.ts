// Fast and spin bowling: finds each delivery in the clip, its key moments (back-foot contact, front-foot
// contact, release) and reads the measurements coaches and biomechanists use, for the camera angle given.
import { angle, fromVertical, J, Kin, leanX } from './kin.ts';
import { deriv, mean, median, peaks, quantile, speed2 } from './signal.ts';
import { LM, other } from './types.ts';
import type { Confidence, Event, Metric, Rep, Side, View } from './types.ts';

type Ctx = { k: Kin; arm: Side; view: View; dir: number; heightM?: number };

/** Why an arm measurement is left out: shown to the player in place of a number. */
export const ARM_BLUR = 'The bowling arm was a blur at release in this video, so its position could not be read. Film at 60 frames a second or more, closer to the bowler.';

/** Bowling arm: the wrist that moves fastest while it is above its shoulder. */
export function bowlingArm(k: Kin): { arm: Side; sure: boolean } {
  const score = (s: Side) => {
    const j = J(s);
    const sp = speed2(k.SX[j.wr], k.SY[j.wr], k.t);
    let best = 0;
    for (let i = 0; i < k.n; i++) {
      if (!(k.Y[j.wr][i] < k.Y[j.sh][i])) continue;
      const v = sp[i] / k.stature[i];
      if (v > best) best = v;
    }
    return best;
  };
  const l = score('L'), r = score('R');
  return { arm: r >= l ? 'R' : 'L', sure: Math.max(l, r) > 1.4 * Math.min(l, r) };
}

/** Bowling wrist speed in statures per second. */
function wristSpeed(k: Kin, arm: Side) {
  const j = J(arm);
  const sp = speed2(k.SX[j.wr], k.SY[j.wr], k.t);
  return sp.map((v, i) => v / k.stature[i]);
}

/** How a release was found: from the bowling arm itself, or from the delivery stride when the arm was a blur. */
export type ReleaseHow = 'arm' | 'stride';

/**
 * Release frames, one per delivery, deliveries at least 2.5 s apart.
 *
 * Real footage taught two things the simulated tests could not. At 25–30 frames a second the arm pumping in
 * the run-up looks as fast on screen as the arm at release, so "fastest wrist" picks the run-up. And from
 * a distance the bowling arm at release is a motion blur the pose model cannot place, while the legs and
 * trunk stay clear. So each delivery is found from the delivery stride (the legs), and release is read
 * from the arm only when the arm is clearly seen going over the top just after the front foot lands;
 * otherwise it is put a typical 0.1 s after front-foot landing and marked as estimated.
 */
export function findReleasesHow(k: Kin, arm: Side): { i: number; how: ReleaseHow }[] {
  const j = J(arm);
  const sp = wristSpeed(k, arm);
  const sep = 2.5 * k.fps;
  // 1. Delivery strides: feet far apart along the ground while the body is still travelling.
  const lA = J('L').ank, rA = J('R').ank;
  const hip = k.mid(LM.lHip, LM.rHip, true);
  const spread = new Float64Array(k.n).fill(NaN);
  for (let i = 0; i < k.n; i++) {
    const d = Math.hypot(k.SX[lA][i] - k.SX[rA][i], k.SY[lA][i] - k.SY[rA][i]) / k.stature[i];
    if (Number.isFinite(d)) spread[i] = d;
  }
  const travel = (i: number) => {
    const a = k.at(k.t[i] - 0.4);
    return Math.abs(hip.x[i] - hip.x[a]) / k.stature[i] + Math.abs(k.stature[i] / k.stature[a] - 1) * 2;
  };
  const strides = peaks(spread, 0.45, Math.round(0.6 * k.fps)).filter((i) => travel(i) > 0.25);
  // 2. Arm over the top: the bowling wrist at a high point above the head, moving fast around it.
  const over: number[] = [];
  for (let i = 1; i < k.n - 1; i++) {
    const up = (k.Y[LM.nose][i] - k.Y[j.wr][i]) / k.stature[i];
    if (!(up > 0.08) || !(k.V[j.wr][i] >= 0.5)) continue;
    if (!(k.Y[j.wr][i] <= k.Y[j.wr][i - 1] && k.Y[j.wr][i] <= k.Y[j.wr][i + 1])) continue;
    const w = Math.max(1, Math.round(0.08 * k.fps));
    let fast = 0;
    for (let q = Math.max(0, i - w); q <= Math.min(k.n - 1, i + w); q++) if (sp[q] > fast) fast = sp[q];
    if (fast > 2) over.push(i);
  }
  const out: { i: number; how: ReleaseHow }[] = [];
  const near = (i: number) => out.some((r) => Math.abs(r.i - i) < sep);
  // Strides first. The widest step can be the delivery stride or, for a spinner, the step after release, so
  // the front-foot landing is found first (from a provisional release just after the widest step) and the
  // release is then looked for from landing onwards: never before it, which also rules out the arms-up
  // "coil" at back-foot landing.
  const ctx0: Ctx = { k, arm, view: 'side', dir: 1 };
  for (const s of strides) {
    // A walking step alone cannot establish a delivery. Look for either wrist rising above shoulder level.
    let raised = false;
    for (let q = Math.max(0, s - Math.round(0.45 * k.fps)); q <= Math.min(k.n - 1, s + Math.round(0.3 * k.fps)); q++) {
      if (k.Y[LM.lWr][q] < k.Y[LM.lSh][q] || k.Y[LM.rWr][q] < k.Y[LM.rSh][q]) raised = true;
    }
    if (!raised) continue;
    const guess = Math.min(k.n - 1, s + Math.round(0.1 * k.fps));
    const ffc0 = bowlingEvents(ctx0, guess).find((e) => e.key === 'ffc')?.i;
    const landing = ffc0 ?? Math.max(0, s - Math.round(0.3 * k.fps));
    // A peak just before the wide step can be the raised front arm. Keep earlier
    // landings for spinners whose widest step comes in the follow-through.
    const from = over.some((i) => i >= landing && i < s && s - i <= 0.1 * k.fps) ? s : landing;
    const hi = Math.min(k.n - 1, from + Math.round(0.3 * k.fps));
    const arms = over.filter((i) => i >= from && i <= hi);
    const i = arms.length ? arms.reduce((a, b) => ((k.Y[LM.nose][b] - k.Y[j.wr][b]) / k.stature[b] > (k.Y[LM.nose][a] - k.Y[j.wr][a]) / k.stature[a] ? b : a))
      : Math.min(k.n - 1, from + Math.round(0.1 * k.fps));
    if (!near(i)) out.push({ i, how: arms.length ? 'arm' : 'stride' });
  }
  // Then any clear arm-over-the-top with no stride seen (legs out of frame): keep the highest in each 2.5 s.
  const spare = over.filter((i) => !near(i)).sort((a, b) => k.Y[j.wr][a] - k.Y[j.wr][b]);
  for (const i of spare) if (!near(i) && sp[i] >= 0 && (k.Y[LM.nose][i] - k.Y[j.wr][i]) / k.stature[i] > 0.15) out.push({ i, how: 'arm' });
  return out.sort((a, b) => a.i - b.i);
}

/** Release frames only (see findReleasesHow). */
export function findReleases(k: Kin, arm: Side): number[] {
  return findReleasesHow(k, arm).map((r) => r.i);
}

/**
 * Camera angle for a bowler. Running across the frame means side-on. Otherwise the shoulders tell front from
 * behind: facing the camera, the player's left shoulder is on the right of the picture. Growing or shrinking
 * in the frame settles what is left; on its own it fails, because the last strides change size very little.
 */
export function bowlingView(k: Kin, br: number): { view: View; dir: number; sure: boolean } {
  const a = k.at(k.t[br] - 1.0), b = k.at(k.t[br] - 0.2);
  const hip = k.mid(LM.lHip, LM.rHip, true);
  const dx = (hip.x[b] - hip.x[a]) / median(k.stature.subarray(a, b + 1));
  const grow = Math.log(k.stature[b] / k.stature[a]);
  const dir = Math.sign(hip.x[b] - hip.x[a]) || 1;
  const order: number[] = [];
  for (let i = a; i <= br; i++) { const o = (k.X[LM.lSh][i] - k.X[LM.rSh][i]) / k.stature[i]; if (Number.isFinite(o)) order.push(o); }
  const turn = order.length ? median(order) : 0;
  if (Number.isFinite(dx) && Math.abs(dx) > 0.75 && Math.abs(dx) > 4 * Math.abs(grow || 0)) return { view: 'side', dir, sure: Math.abs(dx) > 1 };
  if (Math.abs(turn) > 0.07) return { view: turn > 0 ? 'front' : 'behind', dir, sure: !(grow * turn < 0 && Math.abs(grow) > 0.15) };
  if (Math.abs(grow) > 0.11) return { view: grow > 0 ? 'front' : 'behind', dir, sure: Math.abs(grow) > 0.22 };
  return { view: 'side', dir, sure: false };
}

/** A foot's position (mean of ankle, heel and toe that are visible) and its speed in statures/s. */
function foot(k: Kin, s: Side) {
  const j = J(s);
  const x = new Float64Array(k.n), y = new Float64Array(k.n);
  for (let i = 0; i < k.n; i++) {
    let sx = 0, sy = 0, c = 0;
    for (const p of [j.ank, j.heel, j.toe]) if (k.ok(p, i)) { sx += k.SX[p][i]; sy += k.SY[p][i]; c++; }
    x[i] = c ? sx / c : NaN; y[i] = c ? sy / c : NaN;
  }
  const sp = speed2(x, y, k.t).map((v, i) => v / k.stature[i]);
  // Lowest point of the foot (largest y), for ground level.
  const low = new Float64Array(k.n);
  for (let i = 0; i < k.n; i++) low[i] = Math.max(...[j.ank, j.heel, j.toe].map((p) => (k.ok(p, i) ? k.SY[p][i] : -Infinity)));
  return { x, y, sp, low };
}

/** Start of the run of "planted" frames that ends at or after `end`, searching back no further than `from`. */
function plantStart(sp: Float64Array, from: number, end: number, thr: number): number {
  let i = end;
  // Allow the foot to still be settling at `end` itself.
  while (i > from && !(sp[i] < thr)) i--;
  if (i <= from) return -1;
  while (i > from && sp[i - 1] < thr) i--;
  return i;
}

/**
 * Speed (statures per second) below which a foot counts as planted. A fixed value suits a side-on camera,
 * where a running foot crosses the frame fast. From behind or in front the run-up goes along the line of
 * sight and a running foot hardly moves in the picture, so the threshold is scaled to how fast the feet move
 * during this run-up (a planted foot is still in the picture from any angle when the camera is fixed).
 */
function plantThreshold(k: Kin, a: Float64Array, b: Float64Array, br: number): number {
  const lo = k.at(k.t[br] - 1.0), hi = k.at(k.t[br] - 0.45);
  const v: number[] = [];
  for (let i = lo; i <= hi; i++) { if (Number.isFinite(a[i])) v.push(a[i]); if (Number.isFinite(b[i])) v.push(b[i]); }
  const run = quantile(v, 0.75);
  return Number.isFinite(run) ? Math.max(0.12, Math.min(1.1, 0.35 * run)) : 1.1;
}

/**
 * Filtering smooths the instant a foot stops, so the speed test fires a little late. Walk back to the first
 * frame where the foot was already within 0.8% of height of the ground it settles on.
 */
function refineLanding(k: Kin, f: ReturnType<typeof foot>, i: number, from: number): number {
  if (i < 0) return i;
  const end = Math.min(k.n - 1, i + Math.max(2, Math.round(0.05 * k.fps)));
  const ground = median(Array.from(f.low.subarray(i, end + 1)));
  const tol = 0.008 * k.stature[i];
  let j = i;
  while (j > from && f.low[j - 1] >= ground - tol) j--;
  return j;
}

export function bowlingEvents(c: Ctx, br: number): Event[] {
  const { k, arm } = c;
  const front = foot(k, other(arm)), back = foot(k, arm);
  const ev: Event[] = [];
  const add = (key: string, label: string, i: number) => { if (i >= 0) ev.push({ key, label, i, t: k.t[i] }); };
  const fps = k.fps;
  const PLANT = plantThreshold(k, front.sp, back.sp, br);
  const ffcFrom = Math.max(0, br - Math.round(0.5 * fps));
  const ffc = refineLanding(k, front, plantStart(front.sp, ffcFrom, br, PLANT), ffcFrom);
  let bfc = -1;
  if (ffc > 0) {
    // The back foot lands in the half second before the front foot, then stays down until about front-foot contact.
    const lo = Math.max(0, ffc - Math.round(0.6 * fps)), hi = Math.max(0, ffc - 1);
    let last = -1;
    for (let i = hi; i >= lo; i--) if (back.sp[i] < PLANT) { last = i; break; }
    if (last >= 0) bfc = refineLanding(k, back, plantStart(back.sp, lo, last, PLANT), lo);
  }
  const plausible = (a: number, b: number, min: number, max: number) => a >= 0 && b >= 0 && k.t[b] - k.t[a] >= min && k.t[b] - k.t[a] <= max;
  if (bfc >= 0 && plausible(bfc, ffc, 0.04, 0.6)) add('bfc', 'Back foot lands', bfc);
  if (ffc >= 0 && plausible(ffc, br, 0.02, 0.5)) add('ffc', 'Front foot lands', ffc);
  add('br', 'Release', br);
  const end = Math.min(k.n - 1, br + Math.round(0.5 * fps));
  add('ft', 'Follow-through', end);
  return ev.sort((p, q) => p.i - q.i);
}

function confFor(k: Kin, joints: number[], i: number, viewOk: boolean, fpsNeed = 0): { conf: Confidence; why?: string } {
  const v = Math.min(...joints.map((j) => k.V[j][i]));
  if (!viewOk) return { conf: 'low', why: 'This camera angle is not the right one for this measurement.' };
  if (!(v >= 0.5)) return { conf: 'low', why: 'Some of these joints were hard to see in that frame.' };
  // A joint is placed to within a few pixels at best, so a small player on screen means wide error bars on
  // every angle: about ±10° for a player 130 px tall.
  const px = k.stature[i];
  if (px < 90) return { conf: 'low', why: `The player is only about ${Math.round(px)} pixels tall in this video, too small to read angles reliably. Film closer or zoom in.` };
  if (fpsNeed && k.fps < fpsNeed) return { conf: 'medium', why: `At ${Math.round(k.fps)} frames a second this moment can be out by up to ${Math.round(1000 / k.fps)} ms.` };
  if (px < 220) return { conf: 'medium', why: `The player is about ${Math.round(px)} pixels tall, so angles can be out by 5–10°. Closer footage reads more precisely.` };
  return v >= 0.75 ? { conf: 'high' } : { conf: 'medium', why: 'The joints were only partly clear.' };
}

const deg = (v: number) => `${Math.round(v)}°`;
const pctH = (v: number) => `${Math.round(v * 100)}% of height`;

/**
 * Signed shoulder or hip "openness" in the ground plane: 0° side-on (front shoulder pointing at the batter),
 * 90° front-on (chest square to the batter), negative when turned past side-on. Needs an end-on camera, where
 * the pitch runs along the camera's line of sight; uses the pose model's 3D estimate.
 */
export function openness(k: Kin, front: number, back: number, i: number, arm: Side, view: View): number {
  if (view === 'side') return NaN;
  const ux = k.WX[front][i] - k.WX[back][i], uz = k.WZ[front][i] - k.WZ[back][i];
  if (!Number.isFinite(ux) || !Number.isFinite(uz)) return NaN;
  const toward = view === 'front' ? -uz : uz; // MediaPipe: smaller z is nearer the camera
  const o = (arm === 'R' ? 1 : -1) * (view === 'front' ? 1 : -1);
  return (Math.atan2(o * ux, toward) * 180) / Math.PI;
}

/** The same openness read from the 2D image width of the shoulders against their full width in the clip. */
function openness2d(k: Kin, a: number, b: number, i: number, full: number): number {
  const w = Math.abs(k.X[a][i] - k.X[b][i]) / k.stature[i];
  return (Math.asin(Math.min(1, w / full)) * 180) / Math.PI;
}

export function bowlingMetrics(c: Ctx, ev: Event[], how: ReleaseHow = 'arm'): { metrics: Metric[]; kind?: string; missing?: { key: string; label: string; why: string }[] } {
  const { k, arm, view, dir } = c;
  const E = (key: string) => ev.find((e) => e.key === key)?.i ?? -1;
  const bfc = E('bfc'), ffc = E('ffc'), br = E('br');
  const f = J(other(arm)), b = J(arm);
  const missing: { key: string; label: string; why: string }[] = [];
  const m: Metric[] = [];
  const side = view === 'side', end = !side;
  const hm = c.heightM;
  const len = (v: number) => (hm ? `${(v * hm).toFixed(2)} m` : pctH(v));
  const hip = k.mid(LM.lHip, LM.rHip), sh = k.mid(LM.lSh, LM.rSh);

  if (ffc >= 0 && br >= 0 && side) {
    const kf = angle(k, f.hip, f.knee, f.ank, ffc), kb = angle(k, f.hip, f.knee, f.ank, br);
    let kmin = Infinity, imin = ffc;
    for (let i = ffc; i <= br; i++) { const a = angle(k, f.hip, f.knee, f.ank, i); if (a < kmin) { kmin = a; imin = i; } }
    const cf = confFor(k, [f.hip, f.knee, f.ank], ffc, side), cb = confFor(k, [f.hip, f.knee, f.ank], br, side);
    if (Number.isFinite(kf)) m.push({ key: 'kneeFFC', label: 'Front knee at landing', value: kf, text: deg(kf), conf: cf.conf, confWhy: cf.why, at: k.t[ffc],
      help: '180° is a straight leg. Measured at the moment the front foot lands.' });
    if (Number.isFinite(kb)) m.push({ key: 'kneeBR', label: 'Front knee at release', value: kb, text: deg(kb), conf: cb.conf, confWhy: cb.why, at: k.t[br],
      help: 'A straighter front leg at release lets the body pivot over a firm base, which research links with faster release speed.',
      band: { lo: 160, hi: 185, label: 'braced' } });
    if (Number.isFinite(kf) && Number.isFinite(kb) && Number.isFinite(kmin)) {
      const flex = kf - kmin, ext = kb - kmin;
      const cls = flex < 10 && Math.abs(kb - kf) < 10 ? 'Braced (stays firm)'
        : flex < 10 && kb - kf >= 10 ? 'Straightening'
        : flex >= 10 && ext >= 10 ? 'Bends then straightens'
        : 'Bends (collapses)';
      m.push({ key: 'kneeFlex', label: 'Front knee give after landing', value: flex, text: `${deg(flex)} · ${cls}`, conf: [cf.conf, cb.conf].includes('low') ? 'low' : 'medium', at: k.t[imin],
        help: 'How far the front knee bends between landing and release. The four groups follow Portus et al. (2004): braced, straightening, bends then straightens, and bends.',
        band: { lo: 0, hi: 10, label: 'firm' } });
    }
    const tf = leanX(hip.x[ffc], hip.y[ffc], sh.x[ffc], sh.y[ffc]) * dir, tb = leanX(hip.x[br], hip.y[br], sh.x[br], sh.y[br]) * dir;
    if (Number.isFinite(tf) && Number.isFinite(tb)) {
      const ct = confFor(k, [LM.lHip, LM.rHip, LM.lSh, LM.rSh], br, side);
      m.push({ key: 'trunkFlex', label: 'Trunk drive from landing to release', value: tb - tf, text: deg(tb - tf), conf: ct.conf, confWhy: ct.why, at: k.t[br],
        help: 'How far the upper body tips forward over the front leg between front-foot landing and release. More forward trunk flexion goes with more pace in published studies.',
        band: { lo: 20, hi: 50, label: 'typical for pace' } });
    }
  }

  if (bfc >= 0 && ffc >= 0 && side) {
    // Read each foot once it has settled (40 ms after landing), not at the blurred instant of contact.
    const fs = Math.min(br, k.at(k.t[ffc] + 0.04)), bs = Math.min(ffc, k.at(k.t[bfc] + 0.04));
    const s = Math.abs(k.SX[f.ank][fs] - k.SX[b.ank][bs]) / k.stature[ffc];
    const cs = confFor(k, [f.ank, b.ank], ffc, side);
    // Nobody bowls with a stride this short: the camera is not side-on, or a foot landing was misread.
    const real = s >= 0.3 || !Number.isFinite(s);
    if (!real) missing.push({ key: 'stride', label: 'Delivery stride', why: 'It came out impossibly short, so the camera is probably not side-on. Check the camera setting above.' });
    if (Number.isFinite(s) && real) m.push({ key: 'stride', label: 'Delivery stride', value: s, text: len(s), conf: cs.conf, confWhy: cs.why, at: k.t[ffc],
      help: 'Distance from the back foot at landing to the front foot at landing. Very short strides cut pace; very long ones make it hard to get over a firm front leg.',
      band: { lo: 0.7, hi: 0.9, label: 'commonly cited' } });
    if (bfc > 0) {
      const a = k.at(k.t[bfc] - 0.35), z = k.at(k.t[bfc] - 0.05);
      const v = deriv(k.mid(LM.lHip, LM.rHip, true).x, k.t);
      const sp = mean(Array.from(v.subarray(a, z + 1)).map((x, i) => Math.abs(x) / k.stature[a + i]));
      if (Number.isFinite(sp) && z - a >= 2) m.push({ key: 'runup', label: 'Run-up speed into the crease', value: sp,
        text: hm ? `${(sp * hm * 3.6).toFixed(1)} km/h` : `${sp.toFixed(1)} heights/s`, conf: 'medium', confWhy: 'Needs a camera that does not move or zoom during the run-up.', at: k.t[z],
        help: 'Speed of the hips over the last strides before the back foot lands. A run-up that is fast but under control carries momentum into the ball.' });
    }
  }

  // The arm at release must have been seen above the shoulder, clearly, for any arm number to mean anything.
  const armSeen = br >= 0 && how === 'arm' && k.V[b.wr][br] >= 0.5 && k.Y[b.wr][br] < k.Y[b.sh][br];
  if (br >= 0 && !armSeen) {
    for (const [key, label] of [['releaseH', 'Release height'], ['armAngle', side ? 'Arm at release, past vertical' : 'Arm slot at release'], ['ffcToBr', 'Landing to release']])
      missing.push({ key, label, why: ARM_BLUR });
  }
  if (br >= 0 && armSeen) {
    const groundY = Math.max(foot(k, other(arm)).low[br], foot(k, arm).low[br]);
    const rh = (groundY - k.Y[b.wr][br]) / k.stature[br];
    const cr = confFor(k, [b.wr, f.ank], br, true, 60);
    if (Number.isFinite(rh)) m.push({ key: 'releaseH', label: 'Release height', value: rh, text: len(rh), conf: end ? 'low' : cr.conf, confWhy: end ? 'From in front or behind, the front foot is nearer or further from the camera than the hand, so the height comes out wrong. Film side-on for this one.' : cr.why, at: k.t[br],
      help: 'Height of the bowling hand above the ground at release. A tall release comes from a high arm and an upright trunk.',
      band: { lo: 1.1, hi: 1.3, label: 'tall action' } });
    const armA = side ? leanX(k.X[b.sh][br], k.Y[b.sh][br], k.X[b.wr][br], k.Y[b.wr][br]) * dir : fromVertical(k.X[b.sh][br], k.Y[b.sh][br], k.X[b.wr][br], k.Y[b.wr][br]);
    if (Number.isFinite(armA)) m.push({ key: 'armAngle', label: side ? 'Arm at release, past vertical' : 'Arm slot at release', value: armA, text: deg(armA), conf: confFor(k, [b.sh, b.wr], br, true, 100).conf, at: k.t[br],
      help: side ? 'Angle of the bowling arm from straight up when the ball leaves the hand, positive when the hand is ahead of the shoulder.'
        : 'Angle of the bowling arm from straight up, seen from the end. 0° is a vertical arm; a round-arm or slingy action is 30° or more.' });
    if (ffc >= 0 && br > ffc) m.push({ key: 'ffcToBr', label: 'Landing to release', value: (k.t[br] - k.t[ffc]) * 1000, text: `${Math.round((k.t[br] - k.t[ffc]) * 1000)} ms`,
      conf: k.fps >= 100 ? 'high' : k.fps >= 50 ? 'medium' : 'low', confWhy: k.fps < 100 ? `Each frame is ${Math.round(1000 / k.fps)} ms at this frame rate.` : undefined, at: k.t[br],
      help: 'Time from front-foot landing to release. Quicker means the energy moves through the body fast; fast bowlers are usually around a tenth of a second.' });
    if (ffc >= 0) {
      const fa = (k.Y[f.sh][ffc] - k.Y[f.wr][ffc]) / k.stature[ffc];
      if (Number.isFinite(fa)) m.push({ key: 'frontArm', label: 'Front arm at landing', value: fa, text: fa > 0.05 ? 'High' : fa > -0.05 ? 'Shoulder height' : 'Low',
        conf: confFor(k, [f.sh, f.wr], ffc, true).conf, at: k.t[ffc],
        help: 'Height of the non-bowling hand against its shoulder at front-foot landing. A high front arm that pulls down hard helps rotation.' });
    }
  }

  if (end && bfc >= 0 && ffc >= 0 && br >= 0) {
    if (!k.has3d) for (const [key, label] of [['shBFC', 'Shoulders at back-foot landing'], ['hipBFC', 'Hips at back-foot landing'], ['sep', 'Hip–shoulder mismatch'], ['scr', 'Shoulder counter-rotation']])
      missing.push({ key, label, why: 'Needs a depth estimate, which the "Most accurate" model does not give. Analyse again with MediaPipe for a rough reading.' });
    // Shoulder and hip alignment, from the 3D estimate and checked against the 2D image width.
    let full = 0;
    for (let i = 0; i < k.n; i++) { const w = Math.abs(k.X[LM.lSh][i] - k.X[LM.rSh][i]) / k.stature[i]; if (w > full && w < 0.4) full = w; }
    const os = openness(k, f.sh, b.sh, bfc, arm, view), oh = openness(k, f.hip, b.hip, bfc, arm, view);
    const o2 = full > 0.1 ? openness2d(k, f.sh, b.sh, bfc, full) : NaN;
    const agree = Number.isFinite(o2) && Number.isFinite(os) && Math.abs(Math.abs(os) - o2) < 20;
    const cv = confFor(k, [f.sh, b.sh, f.hip, b.hip], bfc, true);
    const conf: Confidence = cv.conf === 'low' ? 'low' : agree ? 'medium' : 'low';
    const why = 'Read from the pose model\'s 3D estimate of a single camera. Treat it as a guide and confirm with a coach.';
    let minS = os;
    for (let i = bfc; i <= ffc; i++) { const v = openness(k, f.sh, b.sh, i, arm, view); if (v < minS) minS = v; }
    const scr = os - minS;
    if (Number.isFinite(os)) m.push({ key: 'shBFC', label: 'Shoulders at back-foot landing', value: os, text: `${deg(os)} open`, conf, confWhy: why, at: k.t[bfc],
      help: '0° is side-on (front shoulder pointing at the batter); 90° is chest-on.' });
    if (Number.isFinite(oh)) m.push({ key: 'hipBFC', label: 'Hips at back-foot landing', value: oh, text: `${deg(oh)} open`, conf, confWhy: why, at: k.t[bfc],
      help: '0° is side-on; 90° is chest-on. Hips and shoulders should be lined up at back-foot landing.' });
    if (Number.isFinite(os) && Number.isFinite(oh)) m.push({ key: 'sep', label: 'Hip–shoulder mismatch', value: Math.abs(oh - os), text: deg(Math.abs(oh - os)), conf, confWhy: why, at: k.t[bfc],
      help: 'Difference between hip and shoulder alignment at back-foot landing. Around 30° or more is one sign of a mixed action.',
      band: { lo: 0, hi: 30, label: 'aligned' } });
    if (Number.isFinite(scr)) m.push({ key: 'scr', label: 'Shoulder counter-rotation', value: scr, text: deg(scr), conf, confWhy: why, at: k.t[bfc],
      help: 'How far the shoulders turn back towards side-on after back-foot landing. About 30° or more marks a mixed action, which studies link with lower-back stress fractures in young fast bowlers.',
      band: { lo: 0, hi: 30, label: 'safe range' } });
    const lat = Math.abs(leanX(hip.x[br], hip.y[br], sh.x[br], sh.y[br]));
    if (Number.isFinite(lat)) m.push({ key: 'sideBend', label: 'Side bend at release', value: lat, text: deg(lat), conf: confFor(k, [LM.lHip, LM.rHip, LM.lSh, LM.rSh], br, true).conf, at: k.t[br],
      help: 'How far the upper body leans sideways at release, seen from the end. A big side bend puts load on the lower back.',
      band: { lo: 0, hi: 35, label: 'moderate' } });
    const sideSign = (arm === 'R' ? 1 : -1) * (view === 'behind' ? 1 : -1);
    const across = ((k.X[f.ank][ffc] - k.X[b.ank][bfc]) * sideSign) / k.stature[ffc];
    if (Number.isFinite(across)) m.push({ key: 'footLine', label: 'Front foot against back-foot line', value: across,
      text: `${hm ? `${Math.round(Math.abs(across) * hm * 100)} cm` : pctH(Math.abs(across))} ${across >= 0 ? 'across' : 'open'}`,
      conf: confFor(k, [f.ank, b.ank], ffc, true).conf, at: k.t[ffc],
      help: 'Where the front foot lands sideways compared with the back foot. Far across blocks the hips; far open makes the body fall away.',
      band: { lo: -0.08, hi: 0.12, label: 'in line' } });
    const fall = ((k.X[LM.nose][br] - k.X[f.ank][br]) * -sideSign) / k.stature[br];
    if (Number.isFinite(fall)) m.push({ key: 'headFall', label: 'Head outside front foot at release', value: fall, text: hm ? `${Math.round(fall * hm * 100)} cm` : pctH(fall),
      conf: confFor(k, [LM.nose, f.ank], br, true).conf, at: k.t[br],
      help: 'How far the head is outside the front foot, away from the bowling arm, at release. A head that falls away costs accuracy.',
      band: { lo: -0.05, hi: 0.1, label: 'over the front foot' } });
  }

  // Pace or spin, from how fast the hand moves at release.
  let kind: string | undefined;
  if (br >= 0) {
    const sp = wristSpeed(k, arm);
    const pk = Math.max(...Array.from(sp.subarray(Math.max(0, br - 3), Math.min(k.n, br + 4))).filter(Number.isFinite));
    if (Number.isFinite(pk) && k.fps >= 25) kind = pk > 7 ? 'Pace' : pk > 3.5 ? 'Medium or spin' : undefined;
  }
  return { metrics: m, kind, missing };
}

/** Which arm was highest at the releases already found. */
function armAt(k: Kin, rel: number[]): { arm: Side; sure: boolean } {
  let L = 0, R = 0;
  for (const i of rel) for (let q = Math.max(0, i - 1); q <= Math.min(k.n - 1, i + 1); q++) {
    const l = k.Y[LM.lWr][q], r = k.Y[LM.rWr][q];
    if (Number.isFinite(l) && Number.isFinite(r)) { if (l < r) L++; else R++; }
  }
  return { arm: R >= L ? 'R' : 'L', sure: Math.max(L, R) > 2 * Math.min(L, R) };
}

export function analyseBowling(k: Kin, opts: { arm?: Side; view?: View; heightM?: number; releases?: number[] }) {
  const known = opts.releases?.length ? opts.releases : undefined;
  const armAuto = known ? armAt(k, known) : bowlingArm(k);
  const arm = opts.arm ?? armAuto.arm;
  // The arm signature finds most deliveries; the delivery stride covers those where the arm was a blur.
  const relHow = known ? known.map((i) => ({ i, how: 'arm' as ReleaseHow })) : findReleasesHow(k, arm);
  const rel = relHow.map((r) => r.i);
  const first = rel[0] ?? Math.max(0, k.n - 1);
  const v = bowlingView(k, first);
  const view = opts.view ?? v.view;
  const ctx: Ctx = { k, arm, view, dir: v.dir, heightM: opts.heightM };
  const reps: Rep[] = relHow.map(({ i: br, how }, n) => {
    const events = bowlingEvents(ctx, br);
    const { metrics, kind, missing } = bowlingMetrics(ctx, events, how);
    return { n: n + 1, events, metrics, kind, missing, releaseFrom: how };
  });
  return { reps, arm, armAuto: opts.arm == null, armSure: armAuto.sure, view, viewAuto: opts.view == null, viewSure: v.sure };
}
