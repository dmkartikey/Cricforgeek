// Past analyses, kept in this browser only (localStorage), so a player can see a measurement change over
// weeks of practice. Only the numbers are kept, never the video.
import type { Analysis } from './core/types';
import { summarise } from './core/coach';

export type Session = {
  id: string;
  at: string;
  label: string;
  role: Analysis['role'];
  view: Analysis['view'];
  hand: Analysis['hand'];
  reps: number;
  grade: Analysis['quality']['grade'];
  m: Record<string, { v: number; t: string; l: string }>;
};

const KEY = 'cfg.nets.v1';

export function loadHistory(): Session[] {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '[]') as Session[]; } catch { return []; }
}

function store(list: Session[]) {
  try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, 60))); } catch { /* storage full or blocked */ }
}

export function saveSession(a: Analysis, label: string): Session {
  const m: Session['m'] = {};
  for (const [k, x] of summarise(a.reps)) m[k] = { v: x.value, t: x.text, l: x.label };
  const s: Session = {
    id: Math.random().toString(36).slice(2, 10), at: new Date().toISOString(), label: label.slice(0, 80) || 'Session',
    role: a.role, view: a.view, hand: a.hand, reps: a.reps.length, grade: a.quality.grade, m,
  };
  store([s, ...loadHistory()]);
  return s;
}

export function removeSession(id: string) { store(loadHistory().filter((s) => s.id !== id)); }
