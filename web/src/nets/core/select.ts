// Following one player through a clip when several people are in view (bowler, keeper, umpire, coach).
// The pose model returns up to three people per frame; this picks the same person in every frame.

export type Cand = { img: Float32Array; world: Float32Array; x: number; y: number; size: number; vis: number };
export type Pick = { x: number; y: number; t: number };

/**
 * Start from an anchor frame (where the user marked the player, or else the frame with the biggest,
 * clearest person, since people film the player they want analysed), then follow that person forwards and
 * backwards by position and size. A jump of more than a quarter of the frame is not followed: the frame is
 * left empty rather than switching to someone else.
 */
export function selectPlayer(cands: Cand[][], t: number[], pick?: Pick): { chosen: (Cand | null)[]; crowd: number } {
  const n = cands.length;
  const chosen: (Cand | null)[] = new Array(n).fill(null);
  let crowded = 0, seen = 0;
  for (const c of cands) { if (c.length) seen++; if (c.length > 1) crowded++; }
  let a = -1, ac: Cand | null = null;
  if (pick) {
    let bestDt = Infinity;
    for (let i = 0; i < n; i++) if (cands[i].length && Math.abs(t[i] - pick.t) < bestDt) { bestDt = Math.abs(t[i] - pick.t); a = i; }
    if (a >= 0) ac = cands[a].reduce((p, q) => (Math.hypot(q.x - pick.x, q.y - pick.y) < Math.hypot(p.x - pick.x, p.y - pick.y) ? q : p));
  }
  if (!ac) {
    let best = -Infinity;
    for (let i = 0; i < n; i++) for (const c of cands[i]) { const s = c.size * c.vis; if (s > best) { best = s; a = i; ac = c; } }
  }
  if (!ac || a < 0) return { chosen, crowd: 0 };
  chosen[a] = ac;
  const follow = (from: number, step: 1 | -1) => {
    let last = ac!;
    for (let i = from + step; i >= 0 && i < n; i += step) {
      let best: Cand | null = null, bd = Infinity;
      for (const c of cands[i]) {
        const d = Math.hypot(c.x - last.x, c.y - last.y) + 0.5 * Math.abs(c.size - last.size);
        if (d < bd) { bd = d; best = c; }
      }
      if (best && bd < 0.25) { chosen[i] = best; last = best; }
    }
  };
  follow(a, 1);
  follow(a, -1);
  return { chosen, crowd: seen ? crowded / seen : 0 };
}
