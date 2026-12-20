// Draws notes over the video: the angle or distance being talked about, a line to it, and a short label.
// Colours are fixed rather than from the theme, with dark halos and dark label boxes, because the footage
// behind them can be anything from a floodlit net to a white sky.
import { drawSkeleton } from '../draw';
import type { Kin } from '../core/kin';
import { LM } from '../core/types';
import { arc, bodyPoints, edge, place, wrap, type Box, type Pt } from './layout';
import type { Mark, Note, NoteLevel, Stop } from './notes';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export const LEVEL_WORD: Record<NoteLevel, string> = { safety: 'Check with a coach', fix: 'Work on', watch: 'Worth a look', good: 'Strength', info: 'Measured' };
const INK: Record<NoteLevel, string> = { safety: '#FF8A80', fix: '#FFD54F', watch: '#F4ECD4', good: '#7BE3AE', info: '#A9CCFF' };
const HALO = 'rgba(0,0,0,.6)', BOX = 'rgba(10,16,13,.88)';
const SANS = '"IBM Plex Sans", system-ui, -apple-system, "Segoe UI", sans-serif';

/** Size of one drawing unit for a picture this big: 1 on a phone, more on a large picture so text stays readable. */
export const unit = (w: number, h: number) => Math.max(0.85, Math.min(w, h * 1.2) / 400);

const LIMBS: [number, number][] = [
  [LM.lSh, LM.rSh], [LM.lHip, LM.rHip], [LM.lSh, LM.lHip], [LM.rSh, LM.rHip], [LM.nose, LM.lSh], [LM.nose, LM.rSh],
  [LM.lSh, LM.lEl], [LM.lEl, LM.lWr], [LM.rSh, LM.rEl], [LM.rEl, LM.rWr],
  [LM.lHip, LM.lKnee], [LM.lKnee, LM.lAnk], [LM.rHip, LM.rKnee], [LM.rKnee, LM.rAnk], [LM.lAnk, LM.lToe], [LM.rAnk, LM.rToe],
];

export type Scene = {
  k: Kin; i: number;
  /** Canvas size, and canvas pixels per video pixel. */
  w: number; h: number; s: number;
  skeleton: boolean;
  stop: Stop | null;
};

/** The skeleton for a frame and, when paused on one, its notes. The video picture is expected underneath. */
export function paintScene(ctx: Ctx, o: Scene) {
  const { k, i, s } = o, u = unit(o.w, o.h);
  if (i < 0 || i >= k.n || !k.found[i]) { if (o.stop) paintNotes(ctx, o, u); return; }
  const mu = markUnit(o, u);
  if (o.skeleton) {
    ctx.save();
    ctx.scale(mu, mu); // keeps the line weight in step with the picture and the player
    drawSkeleton(ctx as CanvasRenderingContext2D, { x: (j) => k.X[j][i], y: (j) => k.Y[j][i], ok: (j) => k.ok(j, i) }, s / mu, !!o.stop);
    ctx.restore();
  }
  if (o.stop) paintNotes(ctx, o, u);
}

/** Line weight on the body: finer for a player far from the camera, so the drawing does not bury them. */
const markUnit = (o: Scene, u: number) => u * Math.max(0.45, Math.min(1, (o.k.stature[o.i] * o.s) / (260 * u)) || 1);

function mid(o: Scene, js: number[]): Pt {
  let x = 0, y = 0;
  for (const j of js) { x += o.k.X[j][o.i]; y += o.k.Y[j][o.i]; }
  return { x: (x / js.length) * o.s, y: (y / js.length) * o.s };
}

/** Strokes a path twice, dark then coloured, so it shows on any background. */
function stroke(ctx: Ctx, colour: string, width: number, path: () => void, dash: number[] = []) {
  ctx.setLineDash(dash);
  for (const [c, w] of [[HALO, width * 2.2], [colour, width]] as const) { ctx.strokeStyle = c; ctx.lineWidth = w; ctx.beginPath(); path(); ctx.stroke(); }
  ctx.setLineDash([]);
}
const seg = (ctx: Ctx, a: Pt, b: Pt) => { ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); };
function dot(ctx: Ctx, p: Pt, r: number, colour: string) {
  ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  ctx.fillStyle = colour; ctx.strokeStyle = HALO; ctx.lineWidth = r * 0.6; ctx.stroke(); ctx.fill();
}

/** Draws one mark and returns the spot its label should point at. */
function paintMark(ctx: Ctx, o: Scene, m: Mark, u: number, ink: string): Pt {
  if (m.kind === 'point') {
    const p = mid(o, m.at);
    stroke(ctx, ink, 2.5 * u, () => ctx.arc(p.x, p.y, 13 * u, 0, Math.PI * 2));
    return p;
  }
  if (m.kind === 'angle') {
    const a = mid(o, [m.a]), v = mid(o, [m.b]), c = mid(o, [m.c]);
    const r = Math.max(12 * u, 0.4 * Math.min(Math.hypot(a.x - v.x, a.y - v.y), Math.hypot(c.x - v.x, c.y - v.y)));
    const g = arc(v, a, c);
    stroke(ctx, ink, 3 * u, () => { seg(ctx, a, v); ctx.lineTo(c.x, c.y); });
    ctx.save(); ctx.globalAlpha = 0.3; ctx.fillStyle = ink;
    ctx.beginPath(); ctx.moveTo(v.x, v.y); ctx.arc(v.x, v.y, r, g.from, g.to, g.ccw); ctx.closePath(); ctx.fill();
    ctx.restore();
    stroke(ctx, ink, 2.5 * u, () => ctx.arc(v.x, v.y, r, g.from, g.to, g.ccw));
    dot(ctx, v, 4 * u, ink);
    return v;
  }
  const a = mid(o, m.from), b = mid(o, m.to);
  if (m.kind === 'lean') {
    const len = Math.hypot(b.x - a.x, b.y - a.y), r = 0.45 * len, up = { x: a.x, y: a.y - len }, g = arc(a, up, b);
    stroke(ctx, ink, 2 * u, () => seg(ctx, a, up), [5 * u, 5 * u]);
    stroke(ctx, ink, 3 * u, () => seg(ctx, a, b));
    if (r > 4 * u) stroke(ctx, ink, 2.5 * u, () => ctx.arc(a.x, a.y, r, g.from, g.to, g.ccw));
    dot(ctx, a, 4 * u, ink); dot(ctx, b, 4 * u, ink);
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }
  if (m.kind === 'plumb') {
    const foot = { x: a.x, y: b.y };
    stroke(ctx, ink, 2 * u, () => seg(ctx, a, foot), [5 * u, 5 * u]);
    stroke(ctx, ink, 3 * u, () => seg(ctx, foot, b));
    dot(ctx, a, 4 * u, ink); dot(ctx, b, 4 * u, ink);
    return a;
  }
  if (m.kind === 'height') {
    const foot = { x: a.x, y: b.y }, t = 8 * u;
    stroke(ctx, ink, 2.5 * u, () => { seg(ctx, a, foot); ctx.moveTo(a.x - t, foot.y); ctx.lineTo(a.x + t, foot.y); });
    dot(ctx, a, 5 * u, ink);
    return a;
  }
  stroke(ctx, ink, 3 * u, () => seg(ctx, a, b));
  dot(ctx, a, 4 * u, ink); dot(ctx, b, 4 * u, ink);
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

type Line = { text: string; font: string; size: number; ink: string };
function linesOf(ctx: Ctx, n: Note, max: number, u: number): Line[] {
  const out: Line[] = [];
  const add = (text: string, weight: number, px: number, ink: string) => {
    const size = px * u, font = `${weight} ${size}px ${SANS}`;
    ctx.font = font;
    for (const t of wrap(text, max, (s) => ctx.measureText(s).width)) out.push({ text: t, font, size, ink });
  };
  add(`${LEVEL_WORD[n.level]}${n.rough ? ' · rough' : ''}`, 600, 11, INK[n.level]);
  add(n.title, 700, 14, '#FFFFFF');
  if (n.value) add(n.value, 600, 13, '#FFFFFF');
  return out;
}

function paintNotes(ctx: Ctx, o: Scene, u: number) {
  const { k, i, s } = o, notes = o.stop!.notes;
  ctx.save();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
  const pad = 8 * u, at = (j: number): Pt => ({ x: k.X[j][i] * s, y: k.Y[j][i] * s });
  // The joints were checked when the note was made; check again in case it is shown on another frame.
  const anchors = notes.map((n) => {
    const marks = n.marks.filter((m) => (m.kind === 'angle' ? [m.a, m.b, m.c] : m.kind === 'point' ? m.at : [...m.from, ...m.to]).every((j) => k.ok(j, i)));
    const spots = marks.map((m) => paintMark(ctx, o, m, markUnit(o, u), INK[n.level]));
    return spots[0] ?? null;
  });
  const text = notes.map((n) => linesOf(ctx, n, Math.min(190 * u, o.w * 0.46) - 2 * pad, u));
  const size = text.map((ls) => {
    let w = 0, h = 2 * pad;
    for (const l of ls) { ctx.font = l.font; w = Math.max(w, ctx.measureText(l.text).width); h += l.size * 1.28; }
    return { w: w + 2 * pad + 4 * u, h };
  });
  const body = bodyPoints(LIMBS.filter(([a, b]) => k.ok(a, i) && k.ok(b, i)).map(([a, b]) => [at(a), at(b)]), 10 * u);
  const m = 6 * u, area: Box = { x: m, y: m, w: o.w - 2 * m, h: o.h - 2 * m };
  const boxes = place(area, size.map((z, q) => ({ ...z, to: anchors[q] ?? { x: o.w / 2, y: 0 } })), body, k.ok(LM.nose, i) ? { ...at(LM.nose), r: Math.max(8 * u, 0.11 * k.stature[i] * s) || 8 * u } : null, 6 * u);
  boxes.forEach((b, q) => { const a = anchors[q]; if (a) stroke(ctx, INK[notes[q].level], 1.5 * u, () => seg(ctx, edge(b, a), a)); });
  boxes.forEach((b, q) => {
    ctx.fillStyle = BOX; ctx.fillRect(b.x, b.y, b.w, b.h);
    ctx.fillStyle = INK[notes[q].level]; ctx.fillRect(b.x, b.y, 4 * u, b.h);
    let y = b.y + pad;
    for (const l of text[q]) { ctx.font = l.font; ctx.fillStyle = l.ink; ctx.fillText(l.text, b.x + pad + 4 * u, y + l.size * 0.95); y += l.size * 1.28; }
  });
  ctx.restore();
}

/** The words under the picture in a saved video, so it makes sense to someone who only has the file. */
function stripLines(ctx: Ctx, w: number, u: number, notes: Note[]): string[] {
  ctx.font = `400 ${13 * u}px ${SANS}`;
  const max = w - 24 * u;
  return notes.flatMap((n) => wrap(`${n.title}: ${n.detail}${n.rough ? ' This is a rough reading.' : ''}`, max, (s) => ctx.measureText(s).width));
}
export function stripHeight(ctx: Ctx, w: number, u: number, stops: Stop[]): number {
  ctx.save();
  const n = Math.max(1, ...stops.map((x) => stripLines(ctx, w, u, x.notes).length));
  ctx.restore();
  return 2 * Math.ceil(((24 + 20 + n * 18) * u) / 2);
}
export function paintStrip(ctx: Ctx, b: Box, u: number, head: string, stop: Stop | null) {
  ctx.save();
  ctx.fillStyle = '#0E3125'; ctx.fillRect(b.x, b.y, b.w, b.h);
  ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
  ctx.fillStyle = '#E2B64A'; ctx.font = `600 ${12 * u}px ${SANS}`;
  ctx.fillText(head, b.x + 12 * u, b.y + 23 * u);
  ctx.fillStyle = '#F4ECD4';
  if (stop) stripLines(ctx, b.w, u, stop.notes).forEach((t, q) => ctx.fillText(t, b.x + 12 * u, b.y + (44 + q * 18) * u));
  ctx.restore();
}
