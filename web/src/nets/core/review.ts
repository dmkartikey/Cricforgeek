import { consistency } from './analyse.ts';
import { coach } from './coach.ts';
import type { Analysis, Rep } from './types.ts';

export function reportFor(source: Analysis, selected: Rep[]): Analysis {
  const reps = selected.map((r, i) => ({ ...r, n: i + 1 }));
  return { ...source, reps, consistency: consistency(reps), findings: coach(source.role, reps) };
}

// Compare motion only within a camera view. Similar technique is a review hint, never identity.
export function similar(a: Analysis, r: Rep, b: Analysis, other: Rep) {
  if (a.view !== b.view || a.hand !== b.hand || r.releaseFrom !== 'arm' || other.releaseFrom !== 'arm') return false;
  const limits: Record<string, number> = { armAngle: 12, kneeBR: 15, sideBend: 10, trunkFlex: 12, releaseH: a.heightM ? 0.12 : 0.07, headFall: a.heightM ? 0.1 : 0.06 };
  let count = 0;
  for (const m of r.metrics) {
    if (!limits[m.key] || m.conf === 'low') continue;
    const peer = other.metrics.find(x => x.key === m.key && x.conf !== 'low');
    if (!peer) continue;
    if (!(Math.abs(peer.value - m.value) <= limits[m.key])) return false;
    count++;
  }
  return count >= 3;
}
