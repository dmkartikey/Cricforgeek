// The coach's fact sheet: everything the analysis measured, in words a club player knows. The written
// report, the quick answers and the language model all read from this one sheet, so none of them can say
// something the analysis did not. Plain TypeScript with no browser APIs, testable in Node.
import { coach, summarise } from '../core/coach.ts';
import type { Analysis, Confidence, Finding, Metric, Rep } from '../core/types.ts';
import type { Session } from '../history.ts';

export type Fact = {
  key: string;
  label: string;
  /** The number as the player sees it. */
  text: string;
  value: number;
  /** What the number is and why it matters, in plain words. */
  plain: string;
  /** Where this one sits against the range coaches look for, when there is one. */
  verdict?: string;
  conf: Confidence;
  why?: string;
  at?: number;
  /** Smallest and largest across the balls, as shown to the player. */
  range?: { lo: string; hi: string; n: number };
};

export type Change = {
  key: string;
  label: string;
  before: string;
  now: string;
  when: string;
  trend: 'better' | 'worse' | 'same' | 'changed';
};

export type Facts = {
  role: Analysis['role'];
  /** "delivery" or "shot", for one and for many. */
  one: string;
  many: string;
  reps: number;
  kinds: { kind: string; n: number }[];
  view: string;
  hand: string;
  grade: Confidence;
  issues: string[];
  facts: Fact[];
  missing: { label: string; why: string }[];
  /** Faults in order of importance, then strengths; each marked when it rests only on rough numbers. */
  faults: (Finding & { rough: boolean })[];
  strengths: (Finding & { rough: boolean })[];
  /** Which measurements were most and least alike from ball to ball. */
  steady?: { most: string; least: string; n: number };
  /** Against the last session filmed the same way. */
  last?: { when: string; changes: Change[]; focus?: { title: string; gone: boolean } };
  /** Sessions filmed from another angle or with the other hand, which cannot be compared. */
  otherPast: number;
};

export const SURE: Record<Confidence, string> = { high: 'clear reading', medium: 'fair reading', low: 'rough reading, treat as a guess' };
const VIEW = { side: 'from the side', front: 'from the front', behind: 'from behind' } as const;

/** What each measurement is, and why a player should care. One entry for every key the analysis can produce. */
export const PLAIN: Record<string, string> = {
  kneeFFC: 'How straight your front leg is as it lands. 180° is dead straight.',
  kneeBR: 'How straight your front leg is as you let the ball go. A firm leg gives your body something to bowl over, which turns run-up into pace.',
  kneeFlex: 'How much your front knee gives after landing. Less give means less of your run-up is lost.',
  trunkFlex: 'How far your chest tips forward over your front leg between landing and letting go. This drives pace.',
  stride: 'The length of your last step, back foot to front foot. Too short loses pace; too long makes it hard to stay tall.',
  runup: 'How fast you are moving into the crease.',
  releaseH: 'How high your hand is as you let the ball go. Higher gives more bounce.',
  armAngle: 'How far your bowling arm leans from straight up as you let go.',
  ffcToBr: 'The time from your front foot landing to the ball leaving your hand. Quicker means energy moves through your body faster.',
  frontArm: 'Where your non-bowling arm is as your front foot lands. High, then pulled down hard, helps you turn.',
  shBFC: 'Which way your shoulders point as your back foot lands. 0° is side-on and 90° is chest-on.',
  hipBFC: 'Which way your hips point as your back foot lands. 0° is side-on and 90° is chest-on.',
  sep: 'How far your hips and shoulders point in different directions as your back foot lands. A big gap can load the lower back.',
  scr: 'How far your shoulders twist back after your back foot lands. A lot of twist is linked with lower-back trouble.',
  sideBend: 'How far your body leans sideways as you let go. A big lean puts load on the lower back.',
  footLine: 'Where your front foot lands compared with your back foot, left to right. In line keeps your momentum going at the target.',
  headFall: 'How far your head is outside your front foot as you let go. A head that stays over the foot helps you bowl straight.',
  base: 'How wide your feet are in the stance. About shoulder width keeps you balanced and free to move.',
  stanceKnee: 'How bent your knees are while you wait. 180° is dead straight; a little bend keeps you ready.',
  eyesStance: 'How far your eyes tilt off level while you wait. Level eyes judge the ball best.',
  eyesSwing: 'How far your eyes tilt off level as you swing.',
  openStance: 'Which way your shoulders point in the stance. 0° is side-on.',
  trigToSwing: 'The time from your first movement to the fastest part of your swing.',
  setSync: 'Whether your hands reach the top of the backlift before or after your front foot lands. Close together means you are set in time.',
  backlift: 'How high your hands go before the bat comes down.',
  handSpeed: 'How fast your hands move at the quickest part of the swing.',
  frontKnee: 'How bent your front knee is as you swing. 180° is dead straight; some bend takes your weight into the shot.',
  headKnee: 'Whether your head is in front of or behind your front knee as you swing. In front means you are over the ball.',
  headFlow: 'Whether your head keeps going towards the bowler as the bat comes down, or falls back.',
  headFoot: 'How far your head is to the side of your front foot as you swing. Over the foot means you are in line with the ball.',
  sideLean: 'How far your body leans sideways as you swing. A big lean means you are falling over.',
  finish: 'Whether your head is still over your feet just after the shot.',
};

const day = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(+d) ? 'an earlier day' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};

function verdict(m: Metric): string | undefined {
  if (!m.band) return undefined;
  const at = m.value < m.band.lo ? 'Below' : m.value > m.band.hi ? 'Above' : 'Inside';
  return `${at} the range coaches look for`;
}
/** Distance outside the range coaches look for; 0 inside it. */
const off = (v: number, b: { lo: number; hi: number }) => Math.max(0, b.lo - v, v - b.hi);

/** A saved session has numbers but no confidence or range, so those come from today's measurement of the same thing. */
const asRep = (s: Session): Rep => ({
  n: 1, events: [],
  metrics: Object.entries(s.m).map(([key, x]) => ({ key, label: x.l, value: x.v, text: x.t, conf: s.grade === 'low' ? 'low' : 'medium', help: '' })),
});

/** The player may already have saved this very session: it must not be compared with itself. */
function isSame(s: Session, now: Map<string, Metric>, reps: number) {
  const k = Object.keys(s.m);
  return s.reps === reps && k.length === now.size && k.every((x) => now.has(x) && Math.abs(now.get(x)!.value - s.m[x].v) < 1e-9);
}

/** The coaching rules also mention other bowlers; this report is about the player's own session only. */
const ownOnly = (s: string) => s.split(/(?<=[.!?])\s+/).filter((x) => !/fastest bowlers|fast bowlers are usually/i.test(x)).join(' ');

export function buildFacts(a: Analysis, history: Session[] = []): Facts {
  const now = summarise(a.reps);
  const rough = (f: Finding) => {
    const b = f.basis.map((k) => now.get(k)).filter((m): m is Metric => !!m);
    return !b.length || b.every((m) => m.conf === 'low');
  };
  const facts: Fact[] = [...now].map(([key, m]) => {
    const all = a.reps.flatMap((r) => r.metrics.filter((x) => x.key === key)).sort((x, y) => x.value - y.value);
    const lo = all[0]?.text, hi = all[all.length - 1]?.text;
    return {
      key, label: m.label, text: m.text, value: m.value, plain: PLAIN[key] ?? m.help, verdict: verdict(m), conf: m.conf, why: m.confWhy, at: m.at,
      range: all.length > 1 && lo !== hi ? { lo, hi, n: all.length } : undefined,
    };
  });

  const kinds = new Map<string, number>();
  for (const r of a.reps) if (r.kind) kinds.set(r.kind, (kinds.get(r.kind) ?? 0) + 1);

  const missing = new Map<string, string>();
  for (const r of a.reps) for (const m of r.missing ?? []) if (!now.has(m.key)) missing.set(m.label, m.why);

  // Steadiness compares unlike units, so each spread is taken against the width of its own range.
  const spread = a.consistency.filter((c) => c.n >= 3 && Number.isFinite(c.sd)).flatMap((c) => {
    const m = now.get(c.key);
    return m?.band && m.conf !== 'low' ? [{ label: c.label, s: c.sd / (m.band.hi - m.band.lo), n: c.n }] : [];
  }).sort((x, y) => x.s - y.s);

  const past = history.filter((s) => s.role === a.role && !isSame(s, now, a.reps.length)).sort((x, y) => (x.at < y.at ? 1 : -1));
  const alike = past.filter((s) => s.view === a.view && s.hand === a.hand && s.reps > 0);
  let last: Facts['last'];
  if (alike.length && a.reps.length) {
    const p = alike[0], changes: Change[] = [];
    const sd = new Map(a.consistency.map((c) => [c.key, c.sd]));
    for (const [key, m] of now) {
      const was = p.m[key];
      if (!was || m.conf === 'low' || p.grade === 'low') continue;
      const d = m.value - was.v;
      // Less than one ball normally differs from the next is not a change.
      const noise = Math.max(sd.get(key) || 0, m.band ? 0.1 * (m.band.hi - m.band.lo) : 0.05 * Math.abs(was.v));
      let trend: Change['trend'] = 'changed';
      if (Math.abs(d) <= noise || m.text === was.t) trend = 'same';
      else if (m.band) { const x = off(was.v, m.band) - off(m.value, m.band); trend = x > 1e-9 ? 'better' : x < -1e-9 ? 'worse' : 'same'; }
      changes.push({ key, label: m.label, before: was.t, now: m.text, when: day(p.at), trend });
    }
    const then = coach(a.role, [asRep(p)]).find((f) => f.level !== 'good');
    // Only called fixed when this session could actually see it.
    const seen = then?.basis.some((k) => { const m = now.get(k); return !!m && m.conf !== 'low'; });
    last = {
      when: day(p.at), changes,
      focus: then && seen && p.grade !== 'low' ? { title: then.title, gone: !a.findings.some((f) => f.id === then.id && f.level !== 'good') } : undefined,
    };
  }

  const tidy = (f: Finding) => ({ ...f, detail: ownOnly(f.detail), rough: rough(f) });
  const bowl = a.role === 'bowl';
  return {
    role: a.role, one: bowl ? 'delivery' : 'shot', many: bowl ? 'deliveries' : 'shots', reps: a.reps.length,
    kinds: [...kinds].map(([kind, n]) => ({ kind, n })).sort((x, y) => y.n - x.n),
    view: VIEW[a.view], hand: bowl ? (a.hand === 'R' ? 'right-arm' : 'left-arm') : a.hand === 'R' ? 'right-handed' : 'left-handed',
    grade: a.quality.grade, issues: a.quality.issues, facts,
    missing: [...missing].map(([label, why]) => ({ label, why })),
    faults: a.findings.filter((f) => f.level !== 'good').map(tidy),
    strengths: a.findings.filter((f) => f.level === 'good').map(tidy),
    steady: spread.length >= 2 ? { most: spread[0].label, least: spread[spread.length - 1].label, n: spread[0].n } : undefined,
    last, otherPast: past.length - alike.length,
  };
}

const clock = (t?: number) => (t == null ? '' : `, seen at ${t.toFixed(1)} s`);

/** The sheet as text for the language model, kept short: these models have little room and lose long lists. */
export function sheetText(f: Facts, plan: string[] = [], budget = 6500): string {
  const L: string[] = [];
  L.push(`SESSION: ${f.reps} ${f.reps === 1 ? f.one : f.many}, ${f.hand}, filmed ${f.view}. Clip quality: ${SURE[f.grade]}.`);
  if (f.kinds.length) L.push(`KINDS: ${f.kinds.map((k) => `${k.kind} (${k.n})`).join(', ')}.`);
  L.push('WORK ON, most important first:');
  if (!f.faults.length) L.push('- nothing stood out');
  for (const x of f.faults) L.push(`- ${x.title}${x.level === 'safety' ? ' [see a qualified coach]' : ''}${x.rough ? ' [rough]' : ''}: ${x.detail}${x.drill ? ` Drill: ${x.drill}` : ''}`);
  L.push('STRENGTHS:');
  if (!f.strengths.length) L.push('- none stood out');
  for (const x of f.strengths) L.push(`- ${x.title}${x.rough ? ' [rough]' : ''}: ${x.detail}`);
  if (f.steady) L.push(`REPEATABILITY: most alike: ${f.steady.most}. Changed most: ${f.steady.least}.`);
  if (f.last) {
    L.push(`LAST SESSION (${f.last.when}):`);
    if (f.last.focus) L.push(`- last time's main point, "${f.last.focus.title}", ${f.last.focus.gone ? 'did not show up today' : 'is still there'}`);
    for (const c of f.last.changes.filter((x) => x.trend !== 'same')) L.push(`- ${c.label}: was ${c.before}, now ${c.now} (${c.trend})`);
  }
  if (plan.length) L.push('PLAN:', ...plan.map((p) => `- ${p}`));
  if (f.missing.length) L.push(`NOT MEASURED: ${f.missing.map((m) => m.label).join(', ')}.`);
  L.push('NUMBERS:');
  let used = L.join('\n').length;
  // Clearest first, so a tight budget drops the rough ones.
  const order = { high: 0, medium: 1, low: 2 };
  for (const x of [...f.facts].sort((p, q) => order[p.conf] - order[q.conf])) {
    const s = `- ${x.label}: ${x.text} (${SURE[x.conf]}${clock(x.at)}${x.range ? `; from ${x.range.lo} to ${x.range.hi}` : ''}). ${x.plain}${x.verdict ? ` ${x.verdict}.` : ''}`;
    if (used + s.length > budget) break;
    L.push(s); used += s.length + 1;
  }
  return L.join('\n').slice(0, budget);
}
