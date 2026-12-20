// Batting: finds each shot in the clip from the speed of the hands, its key moments (trigger, stride
// landing, top of the backlift, swing peak near contact, finish) and reads stance, head, base and swing
// measurements for the camera angle given. The pose model sees the hands, not the bat, so bat speed is
// reported as hand speed.
import { angle, fromVertical, J, Kin, leanX } from './kin.ts';
import { argmax, argmin, median, peaks, speed2 } from './signal.ts';
import { LM } from './types.ts';
import type { Confidence, Event, Metric, Rep, Side, View } from './types.ts';

type Ctx = { k: Kin; hand: 'R' | 'L'; view: View; dirB: number; heightM?: number };

export function hands(k: Kin) {
  const x = new Float64Array(k.n), y = new Float64Array(k.n);
  for (let i = 0; i < k.n; i++) {
    const l = k.ok(LM.lWr, i), r = k.ok(LM.rWr, i);
    // Camera-stabilised, so a camera following the shot does not add to hand speed.
    x[i] = l && r ? (k.SX[LM.lWr][i] + k.SX[LM.rWr][i]) / 2 : l ? k.SX[LM.lWr][i] : r ? k.SX[LM.rWr][i] : NaN;
    y[i] = l && r ? (k.SY[LM.lWr][i] + k.SY[LM.rWr][i]) / 2 : l ? k.SY[LM.lWr][i] : r ? k.SY[LM.rWr][i] : NaN;
  }
  const sp = speed2(x, y, k.t).map((v, i) => v / k.stature[i]);
  return { x, y, sp };
}

/**
 * How far the hands travel against the hips around each frame, in statures. A shot carries them a long way;
 * jitter, a twitch of the grip or a shaking camera can be just as quick but goes nowhere.
 */
function travel(k: Kin, h: ReturnType<typeof hands>, i: number): number {
  const hip = k.mid(LM.lHip, LM.rHip, true);
  const w = Math.round(0.35 * k.fps), a = Math.max(0, i - w), b = Math.min(k.n - 1, i + w);
  let best = 0;
  for (let p = a; p < b; p++) for (let q = p + 1; q <= b; q++) {
    const d = Math.hypot(h.x[q] - hip.x[q] - h.x[p] + hip.x[p], h.y[q] - hip.y[q] - h.y[p] + hip.y[p]) / k.stature[i];
    if (d > best) best = d;
  }
  return best;
}

/**
 * Swings: bursts of hand speed that take the hands somewhere, at least a second apart. Within a burst the shot
 * is the first strong peak: after a block or a push, letting go of the bat or bringing it back up is often
 * quicker than the shot.
 */
export function findSwings(k: Kin): number[] {
  const h = hands(k);
  const found = peaks(h.sp, 0.6, Math.round(0.3 * k.fps)).map((i) => ({ i, v: h.sp[i], s: h.sp[i] * Math.min(1, travel(k, h, i) / 0.3) }));
  const top = Math.max(0, ...found.map((p) => p.s));
  // Slow-motion video has slow hands, so the floor drops only when nothing in the clip is quick.
  const all = found.filter((p) => p.s >= (top >= 1 ? Math.max(1, 0.4 * top) : 0.6));
  const out: number[] = [];
  for (let a = 0; a < all.length;) {
    let b = a;
    while (b + 1 < all.length && all[b + 1].i - all[b].i < k.fps) b++;
    const burst = all.slice(a, b + 1), best = Math.max(...burst.map((p) => p.v));
    const first = burst.find((p) => p.v >= 0.6 * best)!;
    // Two peaks close together are one swing: take the faster.
    const near = burst.filter((p) => p.i >= first.i && p.i - first.i <= 0.4 * k.fps);
    out.push(near.reduce((p, q) => (q.v > p.v ? q : p), first).i);
    a = b + 1;
  }
  // A shared grip keeps the wrists close. Ignore brief tracking errors and
  // keep uncertain swings when one wrist is hidden.
  return out.filter((i) => {
    const radius = Math.round(0.2 * k.fps);
    const gaps: number[] = [];
    for (let q = Math.max(0, i - radius); q <= Math.min(k.n - 1, i + radius); q++) {
      if (!(k.V[LM.lWr][q] >= 0.8 && k.V[LM.rWr][q] >= 0.8)) continue;
      const gap = Math.hypot(k.X[LM.lWr][q] - k.X[LM.rWr][q], k.Y[LM.lWr][q] - k.Y[LM.rWr][q]) / k.stature[q];
      if (Number.isFinite(gap)) gaps.push(gap);
    }
    if (travel(k, h, i) < 0.12) return false;
    return gaps.length < 3 || median(gaps) <= 0.15;
  });
}

/**
 * Camera angle for a batter, from the stance (from..to) and the shot. The head looks at the bowler: from the
 * bowler's end it faces the camera, so the left ear is on the right of the picture and the nose is between the
 * ears; from the keeper's end the ears are the other way round. From square of the wicket the feet are spread
 * across the picture, which from either end they are not, since the stride goes along the pitch.
 */
export function battingView(k: Kin, from: number, to: number, shot = to): { view: View; sure: boolean } {
  const ears: number[] = [], prof: number[] = [], st: number[] = [], sw: number[] = [];
  const feet = (i: number) => Math.abs(k.X[LM.lAnk][i] - k.X[LM.rAnk][i]) / k.stature[i];
  const add = (a: number[], v: number) => { if (Number.isFinite(v)) a.push(v); };
  for (let i = from; i <= to; i++) {
    add(ears, (k.X[LM.lEar][i] - k.X[LM.rEar][i]) / k.stature[i]);
    add(prof, (k.X[LM.nose][i] - (k.X[LM.lEar][i] + k.X[LM.rEar][i]) / 2) / k.stature[i]);
    add(st, feet(i));
  }
  const w = Math.round(0.2 * k.fps);
  for (let i = Math.max(0, shot - w); i <= Math.min(k.n - 1, shot + w); i++) add(sw, feet(i));
  const med = (a: number[]) => (a.length ? median(a) : 0);
  const e = med(ears), p = Math.abs(med(prof)), spread = Math.max(med(st), med(sw));
  if (e > 0.05 && p < 0.03 && spread < 0.2) return { view: 'front', sure: e > 0.075 && spread < 0.17 };
  if (e < -0.03 && spread < 0.14) return { view: 'behind', sure: spread < 0.11 };
  return { view: 'side', sure: spread > 0.2 };
}

/**
 * Direction of the bowler along the image x axis, for a side-on camera. In the stance the head turns to
 * face the bowler, so the nose sits on the bowler's side of the ears; the front shoulder is also nearer him.
 */
export function bowlerDirection(k: Kin, from: number, to: number, hand: 'R' | 'L'): number {
  const v: number[] = [];
  for (let i = from; i <= to; i++) {
    const ex = (k.X[LM.lEar][i] + k.X[LM.rEar][i]) / 2;
    if (Number.isFinite(ex) && Number.isFinite(k.X[LM.nose][i])) v.push(k.X[LM.nose][i] - ex);
  }
  const m = median(v);
  if (Number.isFinite(m) && Math.abs(m) > 2) return Math.sign(m);
  const fs = J(hand === 'R' ? 'L' : 'R').sh, bs = J(hand).sh;
  return Math.sign(median(Array.from({ length: to - from + 1 }, (_, n) => k.X[fs][from + n] - k.X[bs][from + n]))) || 1;
}

function conf(k: Kin, joints: number[], i: number, viewOk: boolean): { conf: Confidence; why?: string } {
  const v = Math.min(...joints.map((j) => k.V[j][i]));
  if (!viewOk) return { conf: 'low', why: 'This camera angle is not the right one for this measurement.' };
  if (!(v >= 0.5)) return { conf: 'low', why: 'Some of these joints were hard to see in that frame.' };
  const px = k.stature[i];
  if (px < 90) return { conf: 'low', why: `The player is only about ${Math.round(px)} pixels tall in this video, too small to read angles reliably. Film closer or zoom in.` };
  if (px < 220) return { conf: 'medium', why: `The player is about ${Math.round(px)} pixels tall, so angles can be out by 5–10°. Closer footage reads more precisely.` };
  return v >= 0.75 ? { conf: 'high' } : { conf: 'medium', why: 'The joints were only partly clear.' };
}

const deg = (v: number) => `${Math.round(v)}°`;

export function battingEvents(c: Ctx, peak: number): { ev: Event[]; strideSide?: Side; stance: number } {
  const { k } = c;
  const fps = k.fps;
  const ev: Event[] = [];
  const add = (key: string, label: string, i: number) => { if (i >= 0 && i < k.n) ev.push({ key, label, i, t: k.t[i] }); };
  const h = hands(k);
  // Stance: the stillest stretch in the 1.5 s before the swing, by hand and foot movement.
  const lo = Math.max(0, peak - Math.round(1.5 * fps)), hi = Math.max(lo, peak - Math.round(0.35 * fps));
  const la = speed2(k.SX[LM.lAnk], k.SY[LM.lAnk], k.t), ra = speed2(k.SX[LM.rAnk], k.SY[LM.rAnk], k.t);
  const still = new Float64Array(k.n).fill(NaN);
  for (let i = lo; i <= hi; i++) still[i] = (h.sp[i] + (la[i] + ra[i]) / k.stature[i]);
  const stance = argmin(still, lo, hi) >= 0 ? argmin(still, lo, hi) : lo;
  add('stance', 'Stance', stance);
  // Trigger: first clear foot movement after the stance.
  const moved = (j: number, i: number) => Math.hypot(k.SX[j][i] - k.SX[j][stance], k.SY[j][i] - k.SY[j][stance]) / k.stature[i];
  let trig = -1, strideSide: Side | undefined;
  for (let i = stance + 1; i <= peak; i++) {
    if (moved(LM.lAnk, i) > 0.03 || moved(LM.rAnk, i) > 0.03) { trig = i; break; }
  }
  add('trigger', 'Trigger movement', trig);
  // Stride foot: the foot that travels furthest before the swing peak; landing when it stops.
  const dl = moved(LM.lAnk, peak), dr = moved(LM.rAnk, peak);
  if (Number.isFinite(dl) && Number.isFinite(dr) && Math.max(dl, dr) > 0.05) {
    strideSide = dl >= dr ? 'L' : 'R';
    const sa = J(strideSide).ank;
    const sp = speed2(k.SX[sa], k.SY[sa], k.t).map((v, i) => v / k.stature[i]);
    const fastest = argmax(sp, Math.max(stance, trig), peak);
    if (fastest >= 0) {
      let land = -1;
      for (let i = fastest; i <= Math.min(k.n - 1, peak + Math.round(0.1 * fps)); i++) if (sp[i] < 0.6) { land = i; break; }
      add('land', 'Stride foot lands', land);
    }
  }
  const top = argmin(h.y, Math.max(stance, peak - Math.round(1.0 * fps)), peak);
  // Hands still rising into the swing means the backlift was not seen; the swing itself is not its top.
  if (peak - top >= Math.max(2, Math.round(0.04 * fps))) add('top', 'Top of backlift', top);
  add('swing', 'Swing peak (near contact)', peak);
  add('finish', 'Finish', Math.min(k.n - 1, peak + Math.round(0.45 * fps)));
  return { ev: ev.sort((p, q) => p.i - q.i), strideSide, stance };
}

export function battingMetrics(c: Ctx, ev: Event[], strideSide: Side | undefined): { metrics: Metric[]; kind?: string } {
  const { k, hand, view, dirB } = c;
  const E = (key: string) => ev.find((e) => e.key === key)?.i ?? -1;
  const st = E('stance'), land = E('land'), top = E('top'), sw = E('swing'), fin = E('finish'), trig = E('trigger');
  const m: Metric[] = [];
  const side = view === 'side';
  const hm = c.heightM;
  const len = (v: number) => (hm ? `${Math.round(v * hm * 100)} cm` : `${Math.round(v * 100)}% of height`);
  const frontSide: Side = hand === 'R' ? 'L' : 'R';
  const F = J(frontSide), B = J(hand === 'R' ? 'R' : 'L');
  const h = hands(k);
  const hip = k.mid(LM.lHip, LM.rHip), sh = k.mid(LM.lSh, LM.rSh);

  // Front-foot or back-foot shot: did the stride foot go towards the bowler or away?
  let kind: string | undefined;
  if (strideSide && st >= 0 && sw >= 0) {
    const a = J(strideSide).ank;
    let along: number;
    if (side) along = ((k.SX[a][sw] - k.SX[a][st]) * dirB) / k.stature[sw];
    else along = (view === 'front' ? -1 : 1) * (k.WZ[a][sw] - k.WZ[a][st]) / 1.75; // metres to rough statures
    if (Number.isFinite(along)) kind = along > 0.04 ? 'Front foot' : along < -0.04 ? 'Back foot' : undefined;
  }

  if (st >= 0) {
    const base = Math.hypot(k.X[LM.lAnk][st] - k.X[LM.rAnk][st], k.Y[LM.lAnk][st] - k.Y[LM.rAnk][st]) / k.stature[st];
    if (Number.isFinite(base) && side) m.push({ key: 'base', label: 'Stance width', value: base, text: len(base), ...pick(conf(k, [LM.lAnk, LM.rAnk], st, side)), at: k.t[st],
      help: 'Distance between the ankles in the stance. About shoulder width gives a stable base that still lets you move either way.',
      band: { lo: 0.17, hi: 0.3, label: 'about shoulder width' } });
    const kl = angle(k, LM.lHip, LM.lKnee, LM.lAnk, st), kr = angle(k, LM.rHip, LM.rKnee, LM.rAnk, st);
    const kn = (kl + kr) / 2;
    if (Number.isFinite(kn) && side) m.push({ key: 'stanceKnee', label: 'Knee flex in stance', value: kn, text: deg(kn), ...pick(conf(k, [LM.lKnee, LM.rKnee], st, side)), at: k.t[st],
      help: '180° is straight-legged. A slight flex (about 150–170°) keeps you ready to move.', band: { lo: 145, hi: 172, label: 'ready' } });
    if (!side) {
      const tilt = Math.abs(leanX(k.X[LM.lEye][st], k.Y[LM.lEye][st], k.X[LM.rEye][st], k.Y[LM.rEye][st])) - 90;
      if (Number.isFinite(tilt) && view === 'front') m.push({ key: 'eyesStance', label: 'Eye line in stance', value: Math.abs(tilt), text: `${deg(Math.abs(tilt))} off level`,
        ...pick(conf(k, [LM.lEye, LM.rEye], st, true)), at: k.t[st],
        help: 'Tilt of the line through the eyes. Level eyes judge line and length best.', band: { lo: 0, hi: 12, label: 'level' } });
      const os = openStance(k, st, hand, view);
      if (Number.isFinite(os)) m.push({ key: 'openStance', label: 'Shoulders in stance', value: os, text: os > 25 ? `${deg(os)} open` : 'Side-on',
        conf: 'low', confWhy: 'Read from the pose model\'s 3D estimate of a single camera.', at: k.t[st],
        help: 'How far the chest turns towards the bowler in the stance. Side-on is classical; an open stance is a choice many batters make on purpose.' });
    }
  }

  if (trig >= 0 && st >= 0) {
    const ms = (k.t[sw] - k.t[trig]) * 1000;
    if (Number.isFinite(ms)) m.push({ key: 'trigToSwing', label: 'Trigger to swing peak', value: ms, text: `${Math.round(ms)} ms`,
      conf: k.fps >= 50 ? 'medium' : 'low', confWhy: `Each frame is ${Math.round(1000 / k.fps)} ms at this frame rate.`, at: k.t[trig],
      help: 'Time from the first foot movement to the fastest point of the swing. A very early trigger can leave you set too soon; a late one rushes the shot.' });
  }

  if (land >= 0 && strideSide && st >= 0) {
    const a = J(strideSide).ank;
    const s = Math.hypot(k.SX[a][land] - k.SX[a][st], k.SY[a][land] - k.SY[a][st]) / k.stature[land];
    if (Number.isFinite(s) && side) m.push({ key: 'stride', label: kind === 'Back foot' ? 'Step back' : 'Stride', value: s, text: len(s), ...pick(conf(k, [a], land, side)), at: k.t[land],
      help: 'How far the stride foot moved from the stance to where it landed.' });
  }

  if (top >= 0 && land >= 0) {
    const d = (k.t[top] - k.t[land]) * 1000;
    if (Number.isFinite(d)) m.push({ key: 'setSync', label: 'Backlift top against foot landing', value: d,
      text: Math.abs(d) < 40 ? 'Together' : d > 0 ? `${Math.round(d)} ms after` : `${Math.round(-d)} ms before`,
      conf: k.fps >= 50 ? 'medium' : 'low', confWhy: k.fps < 50 ? `Each frame is ${Math.round(1000 / k.fps)} ms at this frame rate.` : undefined, at: k.t[top],
      help: 'When the hands reach the top of the backlift compared with when the stride foot lands. Good players are usually "set": hands at the top as the foot lands, then the bat comes down.',
      band: { lo: -60, hi: 120, label: 'set in time' } });
  }

  if (top >= 0) {
    const bl = (k.SY[B.sh][top] - h.y[top]) / k.stature[top];
    if (Number.isFinite(bl)) m.push({ key: 'backlift', label: 'Backlift height', value: bl, text: bl > 0.05 ? 'Above the shoulder' : bl > -0.06 ? 'Shoulder height' : 'Below the shoulder',
      ...pick(conf(k, [LM.lWr, LM.rWr, B.sh], top, true)), at: k.t[top],
      help: 'Height of the hands at the top of the backlift against the back shoulder.' });
  }

  if (sw >= 0) {
    const pk = h.sp[sw];
    if (Number.isFinite(pk)) m.push({ key: 'handSpeed', label: 'Peak hand speed', value: pk, text: hm ? `${(pk * hm).toFixed(1)} m/s` : `${pk.toFixed(1)} heights/s`,
      conf: side ? (k.fps >= 50 ? 'medium' : 'low') : 'low', confWhy: side ? 'The pose model tracks the hands, not the bat. Bat speed at the toe is much higher.' : 'From the end the swing moves partly towards the camera, so speed reads low.', at: k.t[sw],
      help: 'Fastest speed of the hands on the handle. It stands in for bat speed: compare it across your own shots, not with other players.' });
    if (side && kind !== 'Back foot') {
      const kf = angle(k, F.hip, F.knee, F.ank, sw);
      if (Number.isFinite(kf)) m.push({ key: 'frontKnee', label: 'Front knee at the swing', value: kf, text: deg(kf), ...pick(conf(k, [F.hip, F.knee, F.ank], sw, side)), at: k.t[sw],
        help: 'A bent front knee (about 130–160°) takes the weight forward into the shot; a locked straight leg often means the weight stayed back.',
        band: { lo: 125, hi: 165, label: 'weight forward' } });
      const ahead = ((k.X[LM.nose][sw] - k.X[F.knee][sw]) * dirB) / k.stature[sw];
      if (Number.isFinite(ahead)) m.push({ key: 'headKnee', label: 'Head against front knee', value: ahead,
        text: Math.abs(ahead) < 0.03 ? 'Over the knee' : ahead > 0 ? `${len(ahead)} ahead` : `${len(-ahead)} behind`, ...pick(conf(k, [LM.nose, F.knee], sw, side)), at: k.t[sw],
        help: 'Where the head is, along the pitch, compared with the front knee near contact. For drives the head is over or just ahead of the front knee.',
        band: { lo: -0.03, hi: 0.08, label: 'over the ball' } });
    }
    if (side && top >= 0) {
      const back = ((k.SX[LM.nose][sw] - k.SX[LM.nose][top]) * dirB) / k.stature[sw];
      if (Number.isFinite(back)) m.push({ key: 'headFlow', label: 'Head moves towards the bowler in the downswing', value: back, text: len(back), ...pick(conf(k, [LM.nose], sw, side)), at: k.t[sw],
        help: 'Positive means the head goes towards the ball as the bat comes down. Negative means it falls back, which often drags the bat across the line.' });
    }
    if (!side) {
      const off = Math.abs(k.X[LM.nose][sw] - k.X[F.ank][sw]) / k.stature[sw];
      if (Number.isFinite(off)) m.push({ key: 'headFoot', label: 'Head over front foot (sideways)', value: off, text: len(off), ...pick(conf(k, [LM.nose, F.ank], sw, true)), at: k.t[sw],
        help: 'Sideways distance between the head and the front foot near contact, seen down the pitch. The line of the ball is not measured.',
        band: { lo: 0, hi: 0.07, label: 'over the line' } });
      const lean = Math.abs(leanX(hip.x[sw], hip.y[sw], sh.x[sw], sh.y[sw]));
      if (Number.isFinite(lean)) m.push({ key: 'sideLean', label: 'Body lean at the swing', value: lean, text: deg(lean), ...pick(conf(k, [LM.lHip, LM.rHip, LM.lSh, LM.rSh], sw, true)), at: k.t[sw],
        help: 'Sideways lean of the trunk, seen down the pitch. A big lean to the off side usually means falling over.', band: { lo: 0, hi: 18, label: 'upright' } });
      if (view === 'front') {
        const tilt = Math.abs(Math.abs(leanX(k.X[LM.lEye][sw], k.Y[LM.lEye][sw], k.X[LM.rEye][sw], k.Y[LM.rEye][sw])) - 90);
        if (Number.isFinite(tilt)) m.push({ key: 'eyesSwing', label: 'Eye line at the swing', value: tilt, text: `${deg(tilt)} off level`, ...pick(conf(k, [LM.lEye, LM.rEye], sw, true)), at: k.t[sw],
          help: 'Tilt of the eyes near contact. Some tilt is natural when driving; a lot means the head has fallen over.', band: { lo: 0, hi: 20, label: 'level enough' } });
      }
    }
  }

  if (fin >= 0) {
    const lx = Math.min(k.X[LM.lAnk][fin], k.X[LM.rAnk][fin]), rx = Math.max(k.X[LM.lAnk][fin], k.X[LM.rAnk][fin]);
    const pad = 0.04 * k.stature[fin];
    const inBase = k.X[LM.nose][fin] >= lx - pad && k.X[LM.nose][fin] <= rx + pad;
    const tilt = fromVertical(hip.x[fin], hip.y[fin], sh.x[fin], sh.y[fin]);
    if (Number.isFinite(tilt)) m.push({ key: 'finish', label: 'Balance at the finish', value: tilt, text: inBase && tilt < 30 ? 'Balanced' : inBase ? `Leaning ${deg(tilt)}` : 'Head outside the base',
      ...pick(conf(k, [LM.nose, LM.lAnk, LM.rAnk], fin, true)), at: k.t[fin],
      help: 'Whether the head is over the feet and the trunk fairly upright just after the swing. Holding the finish shows the weight was under control.' });
  }
  return { metrics: m, kind };
}

function pick(c: { conf: Confidence; why?: string }) { return { conf: c.conf, confWhy: c.why }; }

/** Openness of the shoulders in the stance (0 side-on, 90 chest-on), from the 3D estimate. */
function openStance(k: Kin, i: number, hand: 'R' | 'L', view: View): number {
  const f = J(hand === 'R' ? 'L' : 'R').sh, b = J(hand === 'R' ? 'R' : 'L').sh;
  const ux = k.WX[f][i] - k.WX[b][i], uz = k.WZ[f][i] - k.WZ[b][i];
  if (!Number.isFinite(ux) || !Number.isFinite(uz)) return NaN;
  const toward = view === 'front' ? -uz : uz;
  return (Math.atan2(Math.abs(ux), toward) * 180) / Math.PI;
}

export function analyseBatting(k: Kin, opts: { hand?: 'R' | 'L'; view?: View; heightM?: number }) {
  const sw = findSwings(k);
  const firstSwing = sw[0] ?? k.n - 1;
  const lo = Math.max(0, firstSwing - Math.round(1.5 * k.fps)), hi = Math.max(lo, firstSwing - Math.round(0.4 * k.fps));
  const v = battingView(k, lo, hi, firstSwing);
  const view = opts.view ?? v.view;
  const hand = opts.hand ?? 'R';
  const dirB = bowlerDirection(k, lo, hi, hand);
  const ctx: Ctx = { k, hand, view, dirB, heightM: opts.heightM };
  const reps: Rep[] = sw.map((p, n) => {
    const { ev, strideSide } = battingEvents(ctx, p);
    const { metrics, kind } = battingMetrics(ctx, ev, strideSide);
    return { n: n + 1, events: ev, metrics, kind };
  });
  return { reps, view, viewAuto: opts.view == null, viewSure: v.sure, hand, dirB };
}
