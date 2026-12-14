// Same rule as SEARCH_TEAM_SQL in the pipeline: a World XI, an ICC side or Rest of the World
// is not a country. Used where the page picks one side from a player's team list.

export function isCompositeSide(name: string) {
  const base = name.replace(/\s+Women$/i, '');
  return /(^ICC\b|\bXI$|Rest of the World)/i.test(base);
}

/** The side to print: the first real one in the list (most matches first). A composite side only if nothing else is recorded. */
export function preferredTeam(teams: any[] | undefined): string {
  const names = (teams ?? []).map((t) => String(Array.isArray(t) ? t[0] : t)).filter(Boolean);
  return names.find((n) => !isCompositeSide(n)) ?? names[0] ?? '';
}
