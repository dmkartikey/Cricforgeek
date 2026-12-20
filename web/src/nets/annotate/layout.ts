// Where note labels go: near what they point at, inside the picture, clear of each other and of the player.
// Plain geometry, tested in Node.
export type Box = { x: number; y: number; w: number; h: number };
export type Pt = { x: number; y: number };

const hits = (a: Box, b: Box, gap = 0) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

/** Points along the limbs, close enough together that a label cannot sit between two of them. */
export function bodyPoints(bones: [Pt, Pt][], step: number): Pt[] {
  const out: Pt[] = [];
  for (const [a, b] of bones) {
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step));
    for (let i = 0; i <= n; i++) out.push({ x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n });
  }
  return out;
}

/**
 * Places each label (w × h, pointing at `to`) in turn. Covering another label is ruled out where any free spot
 * exists, covering the player is avoided next, and then the nearest spot wins. The head (`face`, radius r) counts for more.
 */
export function place(area: Box, labels: { w: number; h: number; to: Pt }[], body: Pt[], face: (Pt & { r: number }) | null, pad: number): Box[] {
  const out: Box[] = [];
  for (const l of labels) {
    const w = Math.min(l.w, area.w), h = Math.min(l.h, area.h);
    let best: Box = { x: area.x, y: area.y, w, h }, cost = Infinity;
    const nx = 16, ny = 20;
    for (let a = 0; a <= nx; a++) for (let b = 0; b <= ny; b++) {
      const c = { x: area.x + ((area.w - w) * a) / nx, y: area.y + ((area.h - h) * b) / ny, w, h };
      let s = 0;
      for (const o of out) if (hits(c, o, pad / 2)) s += 1e7;
      for (const p of body) if (p.x > c.x - pad && p.x < c.x + w + pad && p.y > c.y - pad && p.y < c.y + h + pad) s += 1e3;
      if (face && hits(c, { x: face.x - face.r, y: face.y - face.r, w: 2 * face.r, h: 2 * face.r })) s += 2e4;
      s += Math.hypot(Math.max(c.x - l.to.x, 0, l.to.x - c.x - w), Math.max(c.y - l.to.y, 0, l.to.y - c.y - h));
      if (s < cost) { cost = s; best = c; }
    }
    out.push(best);
  }
  return out;
}

/** The nearest point on a label's edge, where its line starts. */
export function edge(b: Box, p: Pt): Pt {
  return { x: Math.max(b.x, Math.min(b.x + b.w, p.x)), y: Math.max(b.y, Math.min(b.y + b.h, p.y)) };
}

/** Breaks text into lines no wider than `max`. A single word that is too wide keeps its own line. */
export function wrap(text: string, max: number, width: (s: string) => number): string[] {
  const out: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (line && width(next) > max) { out.push(line); line = word; } else line = next;
  }
  if (line) out.push(line);
  return out;
}

/** The short way round from direction p to direction q, for drawing an arc inside a joint. */
export function arc(v: Pt, p: Pt, q: Pt): { from: number; to: number; ccw: boolean } {
  const from = Math.atan2(p.y - v.y, p.x - v.x), to = Math.atan2(q.y - v.y, q.x - v.x);
  let d = to - from;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return { from, to, ccw: d < 0 };
}
