// Turns an analysis into notes pinned to exact frames of the video: what to say, when to stop, and which
// joints to point at. Only measurements that were really taken become notes, and unsure ones say so.
// Plain TypeScript with no browser APIs, so it can be tested in Node.
import { coach } from '../core/coach.ts';
import { J, type Kin } from '../core/kin.ts';
import { LM, type Analysis, type Finding, type Metric, type Rep, type Side } from '../core/types.ts';

/** What to draw. Each entry lists joints; where several are given, the point half way between them is used. */
export type Mark =
  /** Arc inside the joint b, between a and c. */
  | { kind: 'angle'; a: number; b: number; c: number }
  /** Tilt of the line from → to against straight up. */
  | { kind: 'lean'; from: number[]; to: number[] }
  /** A measured line between two points. */
  | { kind: 'line'; from: number[]; to: number[] }
  /** How far one point is to the side of another: a plumb line from `from`, and a level line across to `to`. */
  | { kind: 'plumb'; from: number[]; to: number[] }
  /** Height of `from` above `to`. */
  | { kind: 'height'; from: number[]; to: number[] }
  | { kind: 'point'; at: number[] };

export type NoteLevel = Finding['level'] | 'info';

export type Note = {
  id: string;
  /** Video second, stretch of the session and frame within it (an index into that stretch's Kin). */
  t: number; seg: number; i: number;
  /** Ball or shot number, as in Rep.n. */
  rep: number;
  level: NoteLevel;
  title: string;
  /** The measured value, already formatted. */
  value: string;
  /** Plain-English meaning. */
  detail: string;
  /** True when a measurement behind it has low confidence; `why` gives the reason if one is known. */
  rough: boolean; why?: string;
  marks: Mark[];
};

/** A frame to pause on, with at most `MAX_AT_ONCE` notes. */
export type Stop = { t: number; seg: number; i: number; rep: number; notes: Note[]; hold: number };

/** The stretch of video that shows one ball or shot. */
export type Clip = { rep: number; seg: number; from: number; to: number; stops: Stop[] };

export type Part = { k: Kin; t0: number; scale: number };

export const MAX_AT_ONCE = 2;

/** What each measurement looks like on the body. Measurements that are only a time or a speed over a stretch have none. */
export function marksFor(key: string, a: Pick<Analysis, 'role' | 'hand'>, front: Side): Mark[] {
  const f = J(front), b = J(front === 'L' ? 'R' : 'L');
  const hips = [LM.lHip, LM.rHip], shoulders = [LM.lSh, LM.rSh], hands = [LM.lWr, LM.rWr], feet = [LM.lAnk, LM.rAnk];
  const knee = (j: typeof f): Mark => ({ kind: 'angle', a: j.hip, b: j.knee, c: j.ank });
  const line = (from: number[], to: number[]): Mark => ({ kind: 'line', from, to });
  if (a.role === 'bowl') {
    switch (key) {
      case 'kneeFFC': case 'kneeBR': case 'kneeFlex': return [knee(f)];
      case 'trunkFlex': case 'sideBend': return [{ kind: 'lean', from: hips, to: shoulders }];
      case 'stride': case 'footLine': return [line([b.ank], [f.ank])];
      case 'releaseH': return [{ kind: 'height', from: [b.wr], to: [f.ank] }];
      case 'armAngle': return [{ kind: 'lean', from: [b.sh], to: [b.wr] }];
      case 'frontArm': return [line([f.sh], [f.wr])];
      case 'shBFC': case 'scr': return [line([f.sh], [b.sh])];
      case 'hipBFC': return [line([f.hip], [b.hip])];
      case 'sep': return [line([f.sh], [b.sh]), line([f.hip], [b.hip])];
      case 'headFall': return [{ kind: 'plumb', from: [LM.nose], to: [f.ank] }];
    }
    return [];
  }
  switch (key) {
    case 'base': case 'stride': return [line([b.ank], [f.ank])];
    case 'stanceKnee': return [knee(f), knee(b)];
    case 'frontKnee': return [knee(f)];
    case 'eyesStance': case 'eyesSwing': return [line([LM.lEye], [LM.rEye])];
    case 'openStance': return [line([f.sh], [b.sh])];
    case 'setSync': case 'backlift': case 'handSpeed': return [{ kind: 'point', at: hands }];
    case 'headKnee': return [{ kind: 'plumb', from: [LM.nose], to: [f.knee] }];
    case 'headFoot': return [{ kind: 'plumb', from: [LM.nose], to: [f.ank] }];
    case 'headFlow': return [{ kind: 'point', at: [LM.nose] }];
    case 'sideLean': return [{ kind: 'lean', from: hips, to: shoulders }];
    case 'finish': return [{ kind: 'plumb', from: [LM.nose], to: feet }];
  }
  return [];
}

export function jointsOf(m: Mark): number[] {
  if (m.kind === 'angle') return [m.a, m.b, m.c];
  return m.kind === 'point' ? m.at : [...m.from, ...m.to];
}
const seen = (k: Kin, m: Mark, i: number) => jointsOf(m).every((j) => k.ok(j, i));

/** Every note for one ball or shot, findings first, then the remaining measurements, surest first. */
export function notesFor(rep: Rep, a: Analysis, part: Part, front: Side): Note[] {
  const out: Note[] = [], used = new Set<string>(), seg = rep.seg ?? 0;
  const frame = (t: number) => part.k.at((t - part.t0) * part.scale);
  const by = new Map(rep.metrics.map((m) => [m.key, m]));
  const base = (t: number) => ({ t, seg, i: frame(t), rep: rep.n });

  // The session report speaks for all balls together. A note is about the ball on screen, so the same rules
  // are asked about this one alone.
  for (const f of coach(a.role, [rep])) {
    const ms = f.basis.map((k) => by.get(k)).filter((m): m is Metric => !!m && m.at != null && Number.isFinite(m.value));
    const main = ms.find((m) => m.at === f.at) ?? ms[0];
    if (!main) continue;
    ms.forEach((m) => used.add(m.key));
    const at = base(main.at!), rough = ms.find((m) => m.conf === 'low');
    out.push({
      ...at, id: `${rep.n}-${f.id}`, level: f.level, title: f.title, value: main.text, detail: f.detail,
      rough: !!rough, why: rough?.confWhy, marks: marksFor(main.key, a, front).filter((m) => seen(part.k, m, at.i)),
    });
  }
  const order = { high: 0, medium: 1, low: 2 } as const;
  for (const m of [...rep.metrics].sort((p, q) => order[p.conf] - order[q.conf])) {
    if (used.has(m.key) || m.at == null || !Number.isFinite(m.value)) continue;
    const at = base(m.at), marks = marksFor(m.key, a, front).filter((x) => seen(part.k, x, at.i));
    if (!marks.length) continue; // nothing on the body to point at: it stays in the table
    out.push({ ...at, id: `${rep.n}-m-${m.key}`, level: 'info', title: m.label, value: m.text, detail: m.help, rough: m.conf === 'low', why: m.confWhy, marks });
  }
  return out;
}

/** Seconds to stay on a frame: long enough to read it out, within reason. */
export function holdFor(notes: Note[]): number {
  const words = notes.reduce((n, x) => n + `${x.title} ${x.value} ${x.level === 'info' ? '' : x.detail}`.split(/\s+/).length, 0);
  return Math.max(2.5, Math.min(9, 1.5 + words / 4));
}

/**
 * Groups notes into pauses. A finding is never dropped: when one frame has more than fit, the extra ones get a
 * second pause on the same frame. Plain measurements only fill places left over.
 */
export function stopsFor(notes: Note[], measurements = true): Stop[] {
  const frames = new Map<string, Note[]>();
  for (const n of notes) { const key = `${n.seg}:${n.i}`; frames.set(key, [...(frames.get(key) ?? []), n]); }
  const out: Stop[] = [];
  for (const all of frames.values()) {
    const found = all.filter((n) => n.level !== 'info'), info = measurements ? all.filter((n) => n.level === 'info') : [];
    const groups: Note[][] = [];
    for (let q = 0; q < found.length; q += MAX_AT_ONCE) groups.push(found.slice(q, q + MAX_AT_ONCE));
    if (!groups.length && info.length) groups.push([]);
    const last = groups[groups.length - 1];
    while (last && last.length < MAX_AT_ONCE && info.length) last.push(info.shift()!);
    for (const g of groups) out.push({ t: g[0].t, seg: g[0].seg, i: g[0].i, rep: g[0].rep, notes: g, hold: holdFor(g) });
  }
  return out.sort((p, q) => p.t - q.t);
}

/** The video stretch and pauses for every ball or shot, with a little either side and no overlap between them. */
export function clipsFor(a: Analysis, parts: Part[], front: Side, o: { findings?: boolean; measurements?: boolean } = {}): Clip[] {
  const { findings = true, measurements = true } = o;
  const clips: Clip[] = [];
  for (const r of a.reps) {
    const seg = r.seg ?? 0, part = parts[seg];
    if (!part || !r.events.length) continue;
    const ts = [...r.events.map((e) => e.t), ...r.metrics.map((m) => m.at ?? NaN)].filter(Number.isFinite);
    const first = part.t0 + part.k.t[0] / part.scale, last = part.t0 + part.k.t[part.k.n - 1] / part.scale;
    const notes = notesFor(r, a, part, front).filter((n) => findings || n.level === 'info');
    clips.push({
      rep: r.n, seg, stops: stopsFor(notes, measurements),
      // Margins are in real time, so slow-motion footage gets as much of the run-up as normal footage.
      from: Math.max(first, Math.min(...ts) - 0.4 / part.scale), to: Math.min(last, Math.max(...ts) + 0.3 / part.scale),
    });
  }
  clips.sort((p, q) => p.from - q.from);
  for (let q = 1; q < clips.length; q++) {
    const p = clips[q - 1], c = clips[q];
    if (c.from >= p.to) continue;
    // Share the gap, but never cut off a frame that has a note.
    const lo = Math.max(p.from, ...p.stops.map((s) => s.t)), hi = Math.min(c.to, ...c.stops.map((s) => s.t));
    const mid = Math.max(lo, Math.min(hi, (p.to + c.from) / 2));
    p.to = mid; c.from = mid;
  }
  return clips;
}

/** How fast to run the video to show it at `speed` times real life (slow-motion footage is already slow). */
export const rateFor = (speed: number, part: Part) => Math.max(0.0625, Math.min(16, speed / part.scale));
