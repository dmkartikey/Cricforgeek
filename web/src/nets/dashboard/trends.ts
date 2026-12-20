// Comparing a player's own sessions with each other. Plain TypeScript, tested in Node.
// Two rules throughout: only sessions of the same role, hand and camera angle are compared, because a
// measurement changes with the angle it is filmed from; and a change counts only when it is bigger than
// the player's normal ball-to-ball spread and bigger than one camera can misread.
import type { Saved, Session } from '../history.ts';
import { floorOf, fmt, fmtRange } from './stats.ts';

export type Group = { id: string; role: Session['role']; hand: Session['hand']; view: Session['view']; /** Oldest first. */ sessions: Session[] };

export const groupId = (s: Session) => `${s.role}|${s.hand}|${s.view}`;

/** Sessions that can fairly be compared, the group with the most recent session first. */
export function groupsOf(history: Session[]): Group[] {
  const by = new Map<string, Session[]>();
  for (const s of history) by.set(groupId(s), [...(by.get(groupId(s)) ?? []), s]);
  return [...by].map(([id, list]) => ({
    id, role: list[0].role, hand: list[0].hand, view: list[0].view,
    sessions: list.sort((a, b) => Date.parse(a.at) - Date.parse(b.at)),
  })).sort((a, b) => Date.parse(b.sessions[b.sessions.length - 1].at) - Date.parse(a.sessions[a.sessions.length - 1].at));
}

export type Aim = { lo: number; hi: number; label: string };
/** Measurements with no published range, where the coaching notes (core/coach.ts) still say which way is better. */
const ONE_SIDED: Record<string, Aim> = {
  headFlow: { lo: -0.03, hi: Infinity, label: 'not falling back' },
  frontArm: { lo: -0.05, hi: Infinity, label: 'shoulder height or above' },
};
export function aimOf(key: string, ...seen: (Saved | undefined)[]): Aim | null {
  const b = seen.find((s) => s?.b)?.b;
  return b ? { lo: b[0], hi: b[1], label: b[2] } : ONE_SIDED[key] ?? null;
}
export function aimText(key: string, a: Aim, heightM?: number): string {
  return Number.isFinite(a.hi) ? `${fmtRange(key, a.lo, a.hi, heightM)} (${a.label})` : `${fmt(key, a.lo, heightM)} or more (${a.label})`;
}
/** How far outside the range a value is; 0 inside it. */
const outside = (v: number, a: Aim) => Math.max(0, a.lo - v, v - a.hi);

export type Verdict =
  | 'better' | 'worse'
  /** A real change, with no target to say which way is better, or still inside the target range. */
  | 'changed'
  /** Within normal ball-to-ball spread, or too small for the camera to be sure. */
  | 'same'
  /** Too few balls, or no spread saved: no verdict is honest. */
  | 'few'
  | 'rough' | 'different' | 'missing';

export type Change = { verdict: Verdict; diff: number | null; /** The change needed before it counts. */ need: number | null; why: string };

const MIN_BALLS = 3;

export function compare(key: string, a: Saved | undefined, b: Saved | undefined, heightM?: number): Change {
  const no = (verdict: Verdict, why: string, diff: number | null = null): Change => ({ verdict, diff, need: null, why });
  if (!a || !b || !Number.isFinite(a.v) || !Number.isFinite(b.v)) return no('missing', 'Measured in only one of these sessions, so there is nothing to compare.');
  if (a.l !== b.l) return no('different', `Measured as “${a.l.toLowerCase()}” in one and “${b.l.toLowerCase()}” in the other, so they are not compared.`);
  const diff = b.v - a.v;
  if (a.c === 'low' || b.c === 'low') return no('rough', 'At least one of these is a rough estimate, so the difference may not be real.', diff);
  if (a.sd == null || b.sd == null || (a.n ?? 0) < MIN_BALLS || (b.n ?? 0) < MIN_BALLS) {
    const old = a.n == null || b.n == null;
    return no('few', old ? 'One session was saved before ball-to-ball spread was kept, so a real change cannot be told from normal variation.' : `It takes at least ${MIN_BALLS} measured balls in both sessions to tell a real change from normal variation.`, diff);
  }
  const spread = Math.sqrt((a.sd ** 2 + b.sd ** 2) / 2), floor = floorOf(key), need = Math.max(spread, floor);
  if (Math.abs(diff) <= need) {
    return { verdict: 'same', diff, need, why: spread >= floor ? `Within your normal ball-to-ball spread (±${fmt(key, spread, heightM)}), so not a real change yet.` : `Smaller than one camera can measure reliably (about ${fmt(key, floor, heightM)}).` };
  }
  const aim = aimOf(key, b, a);
  if (!aim) return { verdict: 'changed', diff, need, why: 'A real change. There is no target range for this one, so it is neither better nor worse by itself.' };
  const g0 = outside(a.v, aim), g1 = outside(b.v, aim);
  if (g0 === 0 && g1 === 0) return { verdict: 'changed', diff, need, why: 'A real change, and inside the target range both times.' };
  // Being a hair closer or further is not the story when the value has jumped from one side to the other.
  if (Math.abs(g1 - g0) <= floor && g1 > 0 && g0 > 0) return { verdict: 'changed', diff, need, why: 'It moved, but is about as far from the target range as before.' };
  return g1 < g0
    ? { verdict: 'better', diff, need, why: g1 === 0 ? 'Now inside the target range, and by more than your normal spread.' : 'Closer to the target range, by more than your normal spread.' }
    : { verdict: 'worse', diff, need, why: g0 === 0 ? 'It has moved out of the target range.' : 'Further from the target range than before.' };
}

/** Signed change in words: "+12°", "−4 cm". */
export const changeText = (key: string, d: number, heightM?: number) => { const s = fmt(key, d, heightM); return d > 0 && !/^0\D/.test(s) ? `+${s}` : s; };

export type Trend = { key: string; label: string; help?: string; aim: Aim | null; points: { s: Session; m: Saved | null }[]; first: Saved; last: Saved; /** The first session that measured it. */ from: Session; change: Change };

/** A height is used only when every session has the same one; otherwise lengths stay in body heights. */
export const sharedHeight = (list: Session[]) => (list.length && list.every((s) => s.heightM && s.heightM === list[0].heightM) ? list[0].heightM : undefined);

/** Each measurement over the group's sessions. The change is from the first session that has it to the last. */
export function trendsOf(g: Group): Trend[] {
  const keys = [...new Set([...g.sessions].reverse().flatMap((s) => Object.keys(s.m)))];
  const h = sharedHeight(g.sessions);
  const out: Trend[] = [];
  for (const key of keys) {
    const label = [...g.sessions].reverse().find((s) => s.m[key])!.m[key].l;
    const points = g.sessions.map((s) => ({ s, m: s.m[key] && s.m[key].l === label && Number.isFinite(s.m[key].v) ? s.m[key] : null }));
    const have = points.filter((p) => p.m).map((p) => p.m!);
    if (have.length < 2) continue;
    const first = have[0], last = have[have.length - 1];
    out.push({ key, label, help: last.h ?? have.find((m) => m.h)?.h, aim: aimOf(key, ...[...have].reverse()), points, first, last, from: points.find((p) => p.m)!.s, change: compare(key, first, last, h) });
  }
  return out;
}

export type WorkState = 'one' | 'better' | 'worse' | 'cleared' | 'still' | 'unmeasured';
export type Work = {
  id: string; title: string; drill?: string; level: 'safety' | 'fix' | 'watch';
  since: Session; latest: Session;
  /** Still flagged in the latest session, and under what name if the wording moved on. */
  flagged: boolean; now?: string;
  state: WorkState;
  parts: { key: string; label: string; from: Saved; to?: Saved; change: Change }[];
  summary: string;
};

const LEVELS = { safety: 0, fix: 1, watch: 2 } as const;

/** Everything the player was told to work on in this group, and where it stands in the latest session. */
export function workOf(g: Group): Work[] {
  const latest = g.sessions[g.sessions.length - 1];
  const h = sharedHeight(g.sessions);
  const out = new Map<string, Work>();
  for (const s of g.sessions) for (const f of s.f ?? []) {
    if (f.level === 'good' || out.has(f.id)) continue;
    const parts = f.basis.filter((k) => s.m[k]).map((k) => ({ key: k, label: s.m[k].l, from: s.m[k], to: latest.m[k] as Saved | undefined, change: compare(k, s.m[k], latest.m[k], h) }));
    const nowF = latest.f?.find((x) => x.id === f.id && x.level !== 'good');
    const measured = parts.some((p) => p.to);
    const v = parts.map((p) => p.change.verdict);
    const up = v.includes('better'), down = v.includes('worse');
    const state: WorkState = s === latest ? 'one' : !measured ? 'unmeasured' : up && !down ? 'better' : down && !up ? 'worse' : !nowF && latest.f ? 'cleared' : 'still';
    const summary = {
      one: 'First seen in your latest session. Save another filmed from the same angle to see whether it changes.',
      better: nowF ? 'Getting better, though still worth working on.' : 'Getting better, and not flagged in your latest session.',
      worse: 'Further away than when you were first told.',
      cleared: 'Not flagged in your latest session, but the change is too small or uncertain to call it fixed. One more session will help.',
      still: up && down ? 'Mixed: one part is better and another is worse.' : 'No clear change yet.',
      unmeasured: 'Your latest session could not measure this, so there is nothing to compare.',
    }[state];
    out.set(f.id, { id: f.id, title: f.title, drill: nowF?.drill ?? f.drill, level: f.level, since: s, latest, flagged: !!nowF, now: nowF && nowF.title !== f.title ? nowF.title : undefined, state, parts, summary });
  }
  return [...out.values()].sort((a, b) => Number(b.flagged) - Number(a.flagged) || LEVELS[a.level] - LEVELS[b.level]);
}
