// Entry point: pose track in, full analysis out.
import { analyseBatting } from './batting.ts';
import { analyseBowling } from './bowling.ts';
import { coach } from './coach.ts';
import { Kin } from './kin.ts';
import { mean, sd } from './signal.ts';
import { LM } from './types.ts';
import type { Analysis, Confidence, Quality, RawTrack, Rep, Role, Side, View } from './types.ts';

export type Options = { role: Role; view?: View; hand?: 'R' | 'L'; heightM?: number; /** The user said how it was filmed, so nothing was estimated. */ slowKnown?: boolean };

const KEY_JOINTS = [LM.lSh, LM.rSh, LM.lEl, LM.rEl, LM.lWr, LM.rWr, LM.lHip, LM.rHip, LM.lKnee, LM.rKnee, LM.lAnk, LM.rAnk];

type Stats = { fps: number; found: number; vis: number; size: number; feet: number };
const stats = (k: Kin): Stats => ({ fps: k.fps, found: mean(k.found), vis: k.visibility(KEY_JOINTS), size: k.sizeInFrame(), feet: k.visibility([LM.lAnk, LM.rAnk]) });

export function quality(st: Stats, role: Role, reps: Rep[], viewSure: boolean, handSure: boolean, crowd = 0, slow = 1): Quality {
  const { fps, found, vis, size, feet } = st;
  const issues: string[] = [];
  if (slow > 1) issues.push(`This looks like slow motion, about ${slow}× slower than life, so times and speeds were corrected for that. The factor is an estimate: if you know how it was filmed, set "Filmed in" above.`);
  if (fps < 50) issues.push(`The clip is ${Math.round(fps)} frames a second, so ${role === 'bowl' ? 'release and foot landings' : 'contact and foot landing'} can be out by up to ${Math.round(1000 / fps)} ms. Slow-motion (120 or 240 frames a second) makes timings and speeds much more accurate.`);
  if (found < 0.85) issues.push(`The player was not found in ${Math.round((1 - found) * 100)}% of frames. Keep the whole body in the frame and avoid other people crossing in front.`);
  if (!(feet >= 0.4)) issues.push('The feet are not in the picture for much of the clip. Most measurements need the whole body, head to feet.');
  if (Number.isFinite(size) && size < 0.3) issues.push('The player is small in the frame. Stand closer or zoom so they fill at least half the height of the picture.');
  if (Number.isFinite(vis) && vis < 0.6) issues.push('Joints were often hard to see (dark, blurred, loose clothing or blocked). Film in good light with a faster shutter if your phone allows it.');
  if (crowd > 0.2) issues.push('More than one person was in view. If the skeleton follows the wrong one, pause on a clear frame, press "Mark the player", tap them and analyse again.');
  if (!reps.length) issues.push(role === 'bowl' ? 'No delivery was found. Keep the run-up, delivery stride and follow-through in the clip, and the bowling arm in the frame.' : 'No shot was found. Keep the stance, shot and finish in the clip, and both hands in the frame.');
  if (reps.length && !viewSure) issues.push('The camera angle was a guess. Set it above if it is wrong: the measurements depend on it.');
  if (reps.length && !handSure && role === 'bowl') issues.push('The bowling arm was a guess. Set it above if it is wrong.');
  const bad = found < 0.6 || (Number.isFinite(size) && size < 0.15) || (Number.isFinite(vis) && vis < 0.45) || !reps.length;
  const grade: Confidence = bad ? 'low' : fps >= 50 && found >= 0.9 && size >= 0.35 && vis >= 0.7 ? 'high' : 'medium';
  return { fps, found, vis, size, issues, grade };
}

export function consistency(reps: Rep[]) {
  if (reps.length < 2) return [];
  const by = new Map<string, { label: string; v: number[]; text: (x: number) => string }>();
  for (const r of reps) for (const m of r.metrics) {
    const e = by.get(m.key) ?? { label: m.label, v: [], text: (x: number) => x.toFixed(2) };
    e.v.push(m.value);
    by.set(m.key, e);
  }
  return [...by.entries()].filter(([, e]) => e.v.length >= 2).map(([key, e]) => ({ key, label: e.label, mean: mean(e.v), sd: sd(e.v), n: e.v.length, text: '' }));
}

function read(track: RawTrack, o: Options) {
  const k = new Kin(track);
  if (o.role === 'bowl') {
    const r = analyseBowling(k, { arm: o.hand as Side | undefined, view: o.view, heightM: o.heightM, releases: track.releases });
    return { k, reps: r.reps, view: r.view, viewSure: r.viewSure, hand: r.arm as 'R' | 'L', handSure: r.armAuto ? r.armSure : true };
  }
  const r = analyseBatting(k, { hand: o.hand, view: o.view, heightM: o.heightM });
  return { k, reps: r.reps, view: r.view, viewSure: r.viewSure, hand: r.hand, handSure: true };
}

export function analyse(track: RawTrack, o: Options): { analysis: Analysis; kin: Kin } {
  const { k, reps, view, viewSure, hand, handSure } = read(track, o);
  const analysis: Analysis = {
    role: o.role, view, viewAuto: o.view == null, hand, handAuto: o.hand == null,
    quality: quality(stats(k), o.role, reps, viewSure || o.view != null, handSure, track.crowd ?? 0, o.role === 'bowl' && track.releases?.length ? track.slow : 1),
    reps, consistency: consistency(reps), findings: coach(o.role, reps), heightM: o.heightM,
  };
  return { analysis, kin: k };
}

/** The most common answer, counting each stretch by the balls in it and sure answers double. */
function vote<T extends string>(v: { value: T; n: number; sure: boolean }[]): { value: T; sure: boolean } {
  const c = new Map<T, number>();
  let all = 0;
  for (const x of v) { const w = x.n * (x.sure ? 2 : 1); c.set(x.value, (c.get(x.value) ?? 0) + w); all += w; }
  const [value, w] = [...c.entries()].sort((a, b) => b[1] - a[1])[0];
  return { value, sure: w > 0.65 * all && v.some((x) => x.sure && x.value === value) };
}

/**
 * A whole session: every stretch of play analysed on its own, then joined into one report. The camera angle
 * and the player's hand are decided once for the session, so one odd ball cannot flip its own measurements.
 * Event and "show me" times come out in video seconds; `rep.seg` says which stretch's `kins` entry `event.i` indexes.
 */
export function analyseSession(tracks: RawTrack[], o: Options): { analysis: Analysis; kins: Kin[] } | null {
  if (!tracks.length) return null;
  let parts = tracks.map((t) => read(t, o));
  const withReps = parts.filter((p) => p.reps.length);
  const ask = (withReps.length ? withReps : parts);
  const view = vote(ask.map((p) => ({ value: p.view, n: Math.max(1, p.reps.length), sure: p.viewSure })));
  const hand = vote(ask.map((p) => ({ value: p.hand, n: Math.max(1, p.reps.length), sure: p.handSure })));
  parts = parts.map((p, i) => (p.view === view.value && p.hand === hand.value ? p : read(tracks[i], { ...o, view: view.value, hand: hand.value })));
  const reps: Rep[] = parts.flatMap((p, seg) => {
    const { t0, scale } = tracks[seg].video ?? { t0: 0, scale: 1 };
    const vid = (t: number) => t0 + t / scale;
    return p.reps.map((r) => ({
      ...r, seg, events: r.events.map((e) => ({ ...e, t: vid(e.t) })),
      metrics: r.metrics.map((m) => (m.at == null ? m : { ...m, at: vid(m.at) })),
    }));
  }).sort((a, b) => a.events[0].t - b.events[0].t).map((r, i) => ({ ...r, n: i + 1 }));
  const st = parts.map((p) => stats(p.k)), len = parts.map((p) => p.k.n), total = len.reduce((a, b) => a + b, 0);
  const avg = (f: (s: Stats) => number) => { let a = 0, n = 0; st.forEach((s, i) => { const v = f(s); if (Number.isFinite(v)) { a += v * len[i]; n += len[i]; } }); return n ? a / n : NaN; };
  const pooled: Stats = { fps: avg((s) => s.fps), found: avg((s) => s.found), vis: avg((s) => s.vis), size: avg((s) => s.size), feet: avg((s) => s.feet) };
  const crowd = tracks.reduce((a, t, i) => a + (t.crowd ?? 0) * len[i], 0) / total;
  const slow = o.role === 'bowl' && !o.slowKnown ? Math.max(1, ...tracks.filter((t) => t.releases?.length).map((t) => t.slow ?? 1)) : 1;
  const analysis: Analysis = {
    role: o.role, view: view.value, viewAuto: o.view == null, hand: hand.value, handAuto: o.hand == null,
    quality: quality(pooled, o.role, reps, view.sure || o.view != null, hand.sure || o.hand != null, crowd, slow),
    reps, consistency: consistency(reps), findings: coach(o.role, reps), heightM: o.heightM,
  };
  return { analysis, kins: parts.map((p) => p.k) };
}
