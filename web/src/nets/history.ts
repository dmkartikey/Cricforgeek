// Past analyses, kept in this browser only (localStorage), so a player can see a measurement change over
// weeks of practice. Only the numbers are kept, never the video.
import type { Analysis, Confidence, Finding } from './core/types.ts';
import { rowsOf, type Row } from './dashboard/stats.ts';

/** One measurement in a saved session. Sessions saved before December 2026 have only v, t and l. */
export type Saved = {
  /** Typical value (median), the text shown for it, and the measurement's name. */
  v: number; t: string; l: string;
  /** Ball-to-ball spread (one standard deviation) and how many balls it comes from. */
  sd?: number; n?: number;
  c?: Confidence;
  /** Target range, as [low, high, name]. */
  b?: [number, number, string];
  /** Every ball's value in order; null where it was not measured. */
  r?: (number | null)[];
  /** What the number means, in plain words. */
  h?: string;
};

export type Session = {
  id: string;
  at: string;
  label: string;
  role: Analysis['role'];
  view: Analysis['view'];
  hand: Analysis['hand'];
  reps: number;
  grade: Analysis['quality']['grade'];
  m: Record<string, Saved>;
  /** What the player was told: ids, with enough words to show it again. */
  f?: (Pick<Finding, 'id' | 'level' | 'title' | 'basis' | 'drill'>)[];
  /** Balls of each kind ("Front foot": 12). */
  kinds?: Record<string, number>;
  heightM?: number;
  fps?: number;
};

const KEY = 'cfg.nets.v1';
const KEEP = 200;

/** Used only when the browser refuses storage, so progress still works until the page is closed. */
let memory: unknown[] | null = null;

/** Everything stored, unreadable entries included, so that saving never throws an old one away. */
function raw(): unknown[] {
  if (memory) return memory;
  let text: string | null;
  try { text = localStorage.getItem(KEY); } catch { return []; }
  if (!text) return [];
  try {
    const x: unknown = JSON.parse(text);
    if (Array.isArray(x)) return x;
  } catch { /* handled below */ }
  // Damaged: set it aside rather than write over it.
  try { if (!localStorage.getItem(`${KEY}.damaged`)) localStorage.setItem(`${KEY}.damaged`, text); } catch { /* storage full */ }
  return [];
}

const usable = (x: unknown): x is Session => {
  const s = x as Partial<Session> | null;
  return !!s && typeof s === 'object' && typeof s.id === 'string' && Number.isFinite(Date.parse(s.at ?? '')) && (s.role === 'bowl' || s.role === 'bat') && !!s.m && typeof s.m === 'object';
};

/** Newest first. */
export function loadHistory(): Session[] {
  return raw().filter(usable).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** Saves the list; if there is no room, ball-by-ball values go first, oldest sessions first. False if nothing was stored. */
function store(list: unknown[]): boolean {
  const put = (l: unknown[]) => { try { localStorage.setItem(KEY, JSON.stringify(l)); memory = null; return true; } catch { return false; } };
  if (put(list)) return true;
  const slim = [...list];
  for (let i = slim.length - 1; i >= 1; i--) {
    const s = slim[i];
    if (!usable(s) || !Object.values(s.m).some((x) => x.r)) continue;
    slim[i] = { ...s, m: Object.fromEntries(Object.entries(s.m).map(([k, { r: _r, ...x }]) => [k, x])) };
    if (put(slim)) return true;
  }
  memory = list;
  return false;
}

/** A key can cover two movements (a stride and a step back): keep the one seen most. */
function main(rows: Row[]): Row[] {
  const by = new Map<string, Row>();
  for (const r of rows) if (r.n && r.n > (by.get(r.key)?.n ?? 0)) by.set(r.key, r);
  return [...by.values()];
}

const short = (x: number) => Number(x.toPrecision(5));

/** The analysis as it is saved. `at` and `id` are for tests. */
export function toSession(a: Analysis, label: string, at = new Date().toISOString(), id = Math.random().toString(36).slice(2, 10)): Session {
  const m: Session['m'] = {};
  for (const r of main(rowsOf(a))) {
    m[r.key] = {
      v: short(r.mid!), t: r.text, l: r.label, n: r.n, c: r.conf ?? undefined, h: r.help || undefined,
      sd: r.sd != null ? short(r.sd) : undefined, b: r.band && [r.band.lo, r.band.hi, r.band.label],
      r: a.reps.length > 1 ? r.cells.map((c) => (c.value == null ? null : short(c.value))) : undefined,
    };
  }
  const kinds: Record<string, number> = {};
  for (const r of a.reps) if (r.kind) kinds[r.kind] = (kinds[r.kind] ?? 0) + 1;
  return {
    id, at, label: label.slice(0, 80) || 'Session',
    role: a.role, view: a.view, hand: a.hand, reps: a.reps.length, grade: a.quality.grade, m,
    f: a.findings.map(({ id: fid, level, title, basis, drill }) => ({ id: fid, level, title, basis, drill })),
    kinds: Object.keys(kinds).length ? kinds : undefined, heightM: a.heightM, fps: Math.round(a.quality.fps) || undefined,
  };
}

/** Saves and says whether it will still be there next time. `kept` is false when the browser's storage is full or blocked. */
export function trySave(a: Analysis, label: string): { session: Session; kept: boolean } {
  const session = toSession(a, label);
  return { session, kept: store([session, ...raw()].slice(0, KEEP)) };
}

export const saveSession = (a: Analysis, label: string): Session => trySave(a, label).session;

export function removeSession(id: string) { store(raw().filter((s) => (s as Partial<Session> | null)?.id !== id)); }
