// The numbers behind the session dashboard: plain TypeScript, no browser APIs, so it can be tested in Node.
// "Typical" is always the median, as in the coaching notes, so one misread ball does not move it.
import type { Analysis, Confidence, Metric, Rep } from '../core/types.ts';

export type Unit = 'deg' | 'height' | 'ms' | 'run' | 'hand';

const HEIGHT = new Set(['stride', 'releaseH', 'footLine', 'headFall', 'base', 'headKnee', 'headFlow', 'headFoot', 'frontArm', 'backlift']);
const MS = new Set(['ffcToBr', 'setSync', 'trigToSwing']);
/** Shown to the player as a word ("High", "Balanced"), so the typical value is the typical ball's word. */
const WORDS = new Set(['frontArm', 'backlift', 'finish', 'openStance']);

export const unitOf = (key: string): Unit => (HEIGHT.has(key) ? 'height' : MS.has(key) ? 'ms' : key === 'runup' ? 'run' : key === 'handSpeed' ? 'hand' : 'deg');

/** The smallest difference worth believing from one camera. Anything less is measuring error, not technique. */
const FLOOR: Record<Unit, number> = { deg: 5, height: 0.03, ms: 35, run: 0.3, hand: 0.3 };
export const floorOf = (key: string) => FLOOR[unitOf(key)];

/** A number in the unit the player sees. Lengths are kept in body heights and shown in cm when the height is known. */
export function fmt(key: string, v: number, heightM?: number): string {
  if (!Number.isFinite(v)) return 'not measured';
  const u = unitOf(key);
  const s = u === 'deg' ? `${Math.round(v)}°`
    : u === 'ms' ? `${Math.round(v)} ms`
      : u === 'height' ? (heightM ? `${Math.round(v * heightM * 100)} cm` : `${Math.round(v * 100)}% of height`)
        : u === 'run' ? (heightM ? `${(v * heightM * 3.6).toFixed(1)} km/h` : `${v.toFixed(1)} heights/s`)
          : heightM ? `${(v * heightM).toFixed(1)} m/s` : `${v.toFixed(1)} heights/s`;
  return s.replace(/^-(0(\.0)?)(?=\D)/, '$1').replace(/^-/, '−');
}

/** "0 to 7% of height": the unit once, unless it is a degree sign. */
export function fmtRange(key: string, lo: number, hi: number, heightM?: number): string {
  return `${fmt(key, lo, heightM).replace(/(% of height| cm| ms| km\/h| m\/s| heights\/s)$/, '')} to ${fmt(key, hi, heightM)}`;
}

export const median = (a: number[]) => {
  const s = a.filter(Number.isFinite).sort((p, q) => p - q), m = s.length >> 1;
  return !s.length ? NaN : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
/** Sample standard deviation: how far a usual ball sits from the average one. NaN below two values. */
export const sd = (a: number[]) => {
  const v = a.filter(Number.isFinite);
  if (v.length < 2) return NaN;
  const m = v.reduce((p, q) => p + q, 0) / v.length;
  return Math.sqrt(v.reduce((p, q) => p + (q - m) ** 2, 0) / (v.length - 1));
};

const RANK: Record<Confidence, number> = { low: 0, medium: 1, high: 2 };
/** The middle confidence; the lower one when split evenly. */
const midConf = (c: Confidence[]): Confidence => [...c].sort((a, b) => RANK[a] - RANK[b])[(c.length - 1) >> 1];

export type Cell = {
  /** Ball or shot number. */
  n: number;
  /** null when this ball could not be measured. Never zero in its place. */
  value: number | null;
  text: string;
  conf: Confidence | null;
  at?: number;
  /** Why it is missing, or why the confidence is what it is. */
  why?: string;
};
export type Steady = 'steady' | 'some' | 'lots';
export type Row = {
  id: string; key: string; label: string; help: string;
  band?: Metric['band'];
  conf: Confidence | null;
  /** Balls measured. */
  n: number;
  mid: number | null;
  text: string;
  /** Ball-to-ball spread (one standard deviation); null with fewer than three balls. */
  sd: number | null;
  steady: Steady | null;
  /** Balls inside the target range, of those measured; null when there is no range. */
  inBand: number | null;
  cells: Cell[];
};

export const inBand = (v: number, b: { lo: number; hi: number }) => v >= b.lo - 1e-9 && v <= b.hi + 1e-9;

const steadyOf = (key: string, s: number): Steady => (s <= floorOf(key) ? 'steady' : s <= 2.5 * floorOf(key) ? 'some' : 'lots');

/** One row per measurement, with a cell for every ball, measured or not. */
export function rowsOf(a: Pick<Analysis, 'reps' | 'heightM'>): Row[] {
  // A step back and a stride forward share a key but are different movements, so they are kept apart.
  const order: { id: string; key: string; label: string; help: string; band?: Metric['band'] }[] = [];
  const seen = new Set<string>();
  const idOf = (key: string, label: string) => `${key}|${label}`;
  for (const r of a.reps) {
    for (const m of r.metrics) {
      const id = idOf(m.key, m.label);
      if (!seen.has(id)) { seen.add(id); order.push({ id, key: m.key, label: m.label, help: m.help, band: m.band }); }
    }
  }
  const measured = new Set(order.map((o) => o.key));
  for (const r of a.reps) for (const x of r.missing ?? []) {
    const id = idOf(x.key, x.label);
    if (!measured.has(x.key) && !seen.has(id)) { seen.add(id); order.push({ id, key: x.key, label: x.label, help: '' }); }
  }
  return order.map((o) => {
    const ms: Metric[] = [];
    const cells = a.reps.map((r): Cell => {
      const m = r.metrics.find((x) => x.key === o.key && x.label === o.label);
      if (m && Number.isFinite(m.value)) { ms.push(m); return { n: r.n, value: m.value, text: m.text, conf: m.conf, at: m.at, why: m.confWhy }; }
      const alt = r.metrics.find((x) => x.key === o.key);
      const why = r.missing?.find((x) => x.key === o.key)?.why ?? (alt ? `This one was measured as “${alt.label.toLowerCase()}”.` : undefined);
      return { n: r.n, value: null, text: 'Not measured', conf: null, why };
    });
    if (!ms.length) return { ...o, conf: null, n: 0, mid: null, text: 'Not measured', sd: null, steady: null, inBand: null, cells };
    const v = ms.map((m) => m.value), mid = median(v);
    const near = ms.reduce((p, q) => (Math.abs(q.value - mid) < Math.abs(p.value - mid) ? q : p));
    const s = v.length >= 3 ? sd(v) : NaN;
    const conf = midConf(ms.map((m) => m.conf));
    return {
      ...o, conf, n: ms.length, mid,
      text: WORDS.has(o.key) ? near.text : fmt(o.key, mid, a.heightM),
      sd: Number.isFinite(s) ? s : null, // A rough reading says little about how repeatable the player is.
      steady: Number.isFinite(s) && conf !== 'low' ? steadyOf(o.key, s) : null,
      inBand: o.band ? v.filter((x) => inBand(x, o.band!)).length : null, cells,
    };
  });
}

/** The moment a ball is listed under: release for a bowler, the swing for a batter. Seconds of video. */
export const momentOf = (r: Rep): number | null => (r.events.find((e) => e.key === 'br' || e.key === 'swing') ?? r.events[0])?.t ?? null;

export const clock = (t: number) => {
  const s = Math.max(0, Math.round(t));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export type Odd = { n: number; score: number; reasons: { label: string; text: string; usual: string }[] };
export type Best = { n: number; hit: number; of: number };

/**
 * best: the ball with the largest share of its measurements inside their target ranges.
 * odd: the ball furthest from the player's own typical one, if it really stands out.
 * Both look at technique only; neither knows where the ball went.
 */
export function standouts(rows: Row[], reps: Rep[]): { best: Best | null; odd: Odd | null } {
  if (reps.length < 3) return { best: null, odd: null };
  const solid = (c: Cell) => c.value != null && c.conf !== 'low';
  const at = (r: Row, n: number) => r.cells.find((c) => c.n === n)!;

  const tally = reps.map(({ n }) => {
    let hit = 0, of = 0;
    for (const r of rows) {
      const c = at(r, n);
      if (!r.band || !solid(c)) continue;
      of++; if (inBand(c.value!, r.band)) hit++;
    }
    return { n, hit, of };
  });
  const most = Math.max(...tally.map((t) => t.of));
  const fair = tally.filter((t) => t.of >= 3 && t.of >= most / 2);
  // Adding one hit and one miss to each keeps 3 of 3 from beating 9 of 10.
  const rate = (t: Best) => (t.hit + 1) / (t.of + 2);
  const best = fair.length >= 2 ? fair.reduce((p, q) => (rate(q) > rate(p) + 1e-9 ? q : p)) : null;
  const level = best ? fair.every((t) => Math.abs(rate(t) - rate(best)) < 1e-9) : true;

  let odd: Odd | null = null;
  if (reps.length >= 4) {
    const scored = reps.map(({ n }) => {
      const off = rows.filter((r) => r.n >= 4 && solid(at(r, n))).map((r) => {
        const v = r.cells.filter((c) => c.n !== n && c.value != null).map((c) => c.value!);
        const mid = median(v), c = at(r, n);
        // Spread of the other balls, so one wild ball cannot hide itself by widening it.
        return { r, c, mid, z: Math.abs(c.value! - mid) / Math.max(sd(v) || 0, floorOf(r.key)) };
      }).sort((p, q) => q.z - p.z);
      return { n, off, score: off.length >= 3 ? off.reduce((s, x) => s + Math.min(x.z, 5), 0) / off.length : 0 };
    });
    const top = scored.reduce((p, q) => (q.score > p.score ? q : p));
    const rest = median(scored.filter((s) => s !== top).map((s) => s.score));
    if (top.score >= 1.5 && top.score >= 1.5 * rest) {
      odd = { n: top.n, score: top.score, reasons: top.off.filter((x) => x.z >= 1.5).slice(0, 2).map((x) => ({ label: x.r.label, text: x.c.text, usual: x.r.text })) };
    }
  }
  return { best: level ? null : best, odd };
}

export type Kind = { kind: string | null; n: number; reps: number[] };
/** How many of each type of shot or delivery, most common first; null for those that could not be told. */
export function kindsOf(reps: Rep[]): Kind[] {
  const by = new Map<string | null, number[]>();
  for (const r of reps) by.set(r.kind ?? null, [...(by.get(r.kind ?? null) ?? []), r.n]);
  return [...by].map(([kind, ns]) => ({ kind, n: ns.length, reps: ns }))
    .sort((a, b) => Number(a.kind == null) - Number(b.kind == null) || b.n - a.n);
}

export type Totals = {
  balls: number;
  /** Seconds of video from the first ball to the last. */
  over: number | null;
  /** Measurements in range, of those that have a range and were not rough. */
  hit: number; of: number;
  /** Measurements taken and how many of those were rough. */
  taken: number; rough: number; possible: number;
  steadiest: Row | null; loosest: Row | null;
};

export function totals(a: Pick<Analysis, 'reps'>, rows: Row[]): Totals {
  // Each ball is either a stride or a step back, so a shared key is one measurement to take, not two.
  const possible = new Set(rows.map((r) => r.key)).size * a.reps.length;
  let hit = 0, of = 0, taken = 0, rough = 0;
  for (const r of rows) for (const c of r.cells) {
    if (c.value == null) continue;
    taken++;
    if (c.conf === 'low') { rough++; continue; }
    if (r.band) { of++; if (inBand(c.value, r.band)) hit++; }
  }
  const t = a.reps.map(momentOf).filter((x): x is number => x != null);
  // Spreads in different units are compared in multiples of what the camera can resolve.
  const spread = rows.filter((r) => r.sd != null && r.conf !== 'low').sort((p, q) => p.sd! / floorOf(p.key) - q.sd! / floorOf(q.key));
  return {
    balls: a.reps.length, over: t.length > 1 ? Math.max(...t) - Math.min(...t) : null, hit, of, taken, rough, possible,
    steadiest: spread[0] ?? null, loosest: spread.length > 1 ? spread[spread.length - 1] : null,
  };
}
