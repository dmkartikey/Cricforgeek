// Next round-number milestone in internationals, and whether the player is still playing that format.
// Kept free of React so a plain Node script can check the retired-player case.

export type Milestone = { kind: 'runs' | 'wkts'; have: number; next: number; need: number };

const STEPS: Record<string, { r: number[]; w: number[] }> = {
  TEST: { r: [1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000, 11000, 12000, 13000, 14000, 15000, 16000], w: [50, 100, 150, 200, 250, 300, 350, 400, 450, 500, 550, 600, 700, 800] },
  ODI: { r: [1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000, 11000, 12000, 13000, 14000, 15000], w: [50, 100, 150, 200, 250, 300, 350, 400, 450, 500] },
  T20: { r: [500, 1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500, 5000], w: [25, 50, 75, 100, 125, 150, 175, 200] },
};

const DAY = 24 * 60 * 60 * 1000;

function seasonYear(season: unknown): number {
  const years = String(season ?? '').match(/\d{4}/g);
  return years ? Math.max(...years.map(Number)) : 0;
}

/** Latest international in this format, as YYYY-MM-DD.
 *  `recent` only keeps the last 25 innings of the format, so a busy league season can push the
 *  international out of that window. The seasons of the international competitions cover that gap.
 *  A season with no day is dated 31 December of its year. That date is the last day we know about,
 *  not an extra year added on top of the active window. */
export function lastIntlDate(p: any, fk: string): string | null {
  const [fam, g] = String(fk).split('-');
  const intl = (p?.comps ?? []).filter((c: any) => c.fam === fam && c.g === g && /^(men|women)-/.test(String(c.comp)));
  if (!intl.length) return null;
  const ids = new Set(intl.map((c: any) => c.comp));
  const dates: string[] = [];
  for (const kind of ['bat', 'bowl'] as const) {
    for (const row of p?.recent?.[kind] ?? []) {
      if (ids.has(row[1]) && row[0]) dates.push(String(row[0]).slice(0, 10));
    }
  }
  let latest = dates.sort().at(-1) ?? null;
  const maxSeason = Math.max(0, ...intl.flatMap((c: any) => (p?.seasons?.[c.comp] ?? []).map((s: any) => seasonYear(s[0]))));
  const latestYear = latest ? +latest.slice(0, 4) : 0;
  if (maxSeason > latestYear) latest = `${maxSeason}-12-31`;
  return latest;
}

/** How long a gap can be before the player counts as retired from this format.
 *  Men's ODIs and T20Is are played often enough that a year is a real absence.
 *  Women's ODIs come in short series, so a current player (Sciver-Brunt is the example) can go
 *  more than a year between matches. Women's internationals use twice the men's window.
 *  Tests are rarer: two years for men, four for women, whose Tests are only occasional. */
function activeWindow(fk: string) {
  const [fam, g] = fk.split('-');
  const women = g === 'female';
  const years = fam === 'TEST' ? (women ? 4 : 2) : women ? 2 : 1;
  return years * 366 * DAY;
}

/** True when the player has an international in this format within the active window. */
export function activeInFormat(p: any, fk: string, now = new Date()): boolean {
  const last = lastIntlDate(p, fk);
  if (!last) return false;
  const then = Date.parse(`${last}T00:00:00Z`);
  return Number.isFinite(then) && now.getTime() - then <= activeWindow(fk);
}

/** Next round-number milestone in internationals, if the player is close enough for it to be interesting. */
export function milestones(p: any, fk: string): Milestone[] {
  const [fam, g] = fk.split('-');
  const st = STEPS[fam];
  if (!st) return [];
  const intl = (p.comps ?? []).filter((c: any) => c.fam === fam && c.g === g && /^(men|women)-/.test(c.comp));
  const runs = intl.reduce((a: number, c: any) => a + (c.bat?.r ?? 0), 0), wkts = intl.reduce((a: number, c: any) => a + (c.bowl?.w ?? 0), 0);
  const out: Milestone[] = [];
  const nextR = st.r.find((x) => x > runs), nextW = st.w.find((x) => x > wkts);
  if (nextR && runs >= nextR * 0.75 && runs > 0) out.push({ kind: 'runs', have: runs, next: nextR, need: nextR - runs });
  if (nextW && wkts >= nextW * 0.7 && wkts > 0) out.push({ kind: 'wkts', have: wkts, next: nextW, need: nextW - wkts });
  return out;
}
