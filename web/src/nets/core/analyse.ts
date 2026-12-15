// Entry point: pose track in, full analysis out.
import { analyseBatting } from './batting.ts';
import { analyseBowling } from './bowling.ts';
import { coach } from './coach.ts';
import { Kin } from './kin.ts';
import { mean, sd } from './signal.ts';
import { LM } from './types.ts';
import type { Analysis, Confidence, Quality, RawTrack, Rep, Role, Side, View } from './types.ts';

export type Options = { role: Role; view?: View; hand?: 'R' | 'L'; heightM?: number };

const KEY_JOINTS = [LM.lSh, LM.rSh, LM.lEl, LM.rEl, LM.lWr, LM.rWr, LM.lHip, LM.rHip, LM.lKnee, LM.rKnee, LM.lAnk, LM.rAnk];

export function quality(k: Kin, role: Role, reps: Rep[], viewSure: boolean, handSure: boolean, crowd = 0): Quality {
  const found = mean(k.found);
  const vis = k.visibility(KEY_JOINTS);
  const size = k.sizeInFrame();
  const issues: string[] = [];
  if (k.fps < 50) issues.push(`The clip is ${Math.round(k.fps)} frames a second, so ${role === 'bowl' ? 'release and foot landings' : 'contact and foot landing'} can be out by up to ${Math.round(1000 / k.fps)} ms. Slow-motion (120 or 240 frames a second) makes timings and speeds much more accurate.`);
  if (found < 0.85) issues.push(`The player was not found in ${Math.round((1 - found) * 100)}% of frames. Keep the whole body in the frame and avoid other people crossing in front.`);
  const feet = k.visibility([LM.lAnk, LM.rAnk]);
  if (!(feet >= 0.4)) issues.push('The feet are not in the picture for much of the clip. Most measurements need the whole body, head to feet.');
  if (Number.isFinite(size) && size < 0.3) issues.push('The player is small in the frame. Stand closer or zoom so they fill at least half the height of the picture.');
  if (Number.isFinite(vis) && vis < 0.6) issues.push('Joints were often hard to see (dark, blurred, loose clothing or blocked). Film in good light with a faster shutter if your phone allows it.');
  if (crowd > 0.2) issues.push('More than one person was in view. If the skeleton follows the wrong one, pause on a clear frame, press "Mark the player", tap them and analyse again.');
  if (!reps.length) issues.push(role === 'bowl' ? 'No delivery was found. Trim the clip to the run-up, delivery stride and follow-through, and keep the bowling arm in the frame.' : 'No shot was found. Trim the clip to the stance, shot and finish, and keep both hands in the frame.');
  if (reps.length && !viewSure) issues.push('The camera angle was a guess. Set it above if it is wrong: the measurements depend on it.');
  if (reps.length && !handSure && role === 'bowl') issues.push('The bowling arm was a guess. Set it above if it is wrong.');
  const bad = found < 0.6 || (Number.isFinite(size) && size < 0.15) || (Number.isFinite(vis) && vis < 0.45) || !reps.length;
  const grade: Confidence = bad ? 'low' : k.fps >= 50 && found >= 0.9 && size >= 0.35 && vis >= 0.7 ? 'high' : 'medium';
  return { fps: k.fps, found, vis, size, issues, grade };
}

function consistency(reps: Rep[]) {
  if (reps.length < 2) return [];
  const by = new Map<string, { label: string; v: number[]; text: (x: number) => string }>();
  for (const r of reps) for (const m of r.metrics) {
    const e = by.get(m.key) ?? { label: m.label, v: [], text: (x: number) => x.toFixed(2) };
    e.v.push(m.value);
    by.set(m.key, e);
  }
  return [...by.entries()].filter(([, e]) => e.v.length >= 2).map(([key, e]) => ({ key, label: e.label, mean: mean(e.v), sd: sd(e.v), n: e.v.length, text: '' }));
}

export function analyse(track: RawTrack, o: Options): { analysis: Analysis; kin: Kin } {
  const k = new Kin(track);
  let reps: Rep[], view: View, viewAuto: boolean, viewSure: boolean, hand: 'R' | 'L', handAuto: boolean, handSure = true;
  if (o.role === 'bowl') {
    const r = analyseBowling(k, { arm: o.hand as Side | undefined, view: o.view, heightM: o.heightM });
    ({ reps, view, viewAuto, viewSure } = r);
    hand = r.arm; handAuto = r.armAuto; handSure = r.armAuto ? r.armSure : true;
  } else {
    const r = analyseBatting(k, { hand: o.hand, view: o.view, heightM: o.heightM });
    ({ reps, view, viewAuto, viewSure } = r);
    hand = r.hand; handAuto = o.hand == null;
  }
  if (!viewAuto) viewSure = true;
  const q = quality(k, o.role, reps, viewSure, handSure, track.crowd ?? 0);
  const analysis: Analysis = {
    role: o.role, view, viewAuto, hand, handAuto, quality: q, reps,
    consistency: consistency(reps), findings: coach(o.role, reps), heightM: o.heightM,
  };
  return { analysis, kin: k };
}
