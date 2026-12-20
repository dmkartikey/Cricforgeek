// Keeps made-up numbers out of the coach's replies. Small language models invent figures that sound right,
// so every number in a reply must be on the fact sheet with the same unit. A sentence with any other number
// is dropped before the player sees it. This cannot catch a real number tied to the wrong measurement.

type Num = { v: number; unit: string; dp: number };

const UNITS: [RegExp, string][] = [
  [/^\s*(?:°|degrees?\b|deg\b)/i, '°'], [/^\s*(?:%|per ?cent\b)/i, '%'],
  [/^\s*(?:km\/h|kph|kmph|kilomet(?:re|er)s? (?:per|an) hour)/i, 'km/h'], [/^\s*(?:mph|miles (?:per|an) hour)/i, 'mph'],
  [/^\s*(?:m\/s|met(?:re|er)s? (?:per|a) second)/i, 'm/s'], [/^\s*(?:ms\b|milliseconds?\b)/i, 'ms'],
  [/^\s*(?:cm\b|centimet(?:re|er)s?\b)/i, 'cm'], [/^\s*(?:mm\b|millimet(?:re|er)s?\b)/i, 'mm'],
  [/^\s*(?:s\b|secs?\b|seconds?\b)/i, 's'], [/^\s*(?:m\b|met(?:re|er)s?\b)/i, 'm'],
  [/^\s*(?:ht\/s|heights? (?:per|a) second)/i, 'ht/s'], [/^\s*(?:frames?\b|fps\b)/i, 'frames'],
];

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const WORD = new RegExp(`\\b(?:(${TENS.slice(2).join('|')})(?:[- ](${ONES.slice(1, 10).join('|')}))?|(${[...ONES].reverse().join('|')})|(?:a |one )?(hundred))\\b`, 'gi');

/** Numbers written as words become digits when they measure something ("twenty degrees"); "one thing" is left alone. */
const digits = (s: string) => s.replace(WORD, (all, ten, one, small, hundred, at: number, whole: string) => {
  const after = whole.slice(at + all.length);
  if (!UNITS.some(([re]) => re.test(after))) return all;
  return String(hundred ? 100 : small ? ONES.indexOf(small.toLowerCase()) : TENS.indexOf(ten.toLowerCase()) * 10 + (one ? ONES.indexOf(one.toLowerCase()) : 0));
});

export function numbers(text: string): Num[] {
  const s = digits(text), out: Num[] = [];
  // A minus only counts at the start of a number, so "150–170" and "10-15" are two positive numbers.
  for (const m of s.matchAll(/(?<![\w.])[−-]?\d+(?:,\d{3})*(?:\.\d+)?/g)) {
    const raw = m[0].replace('−', '-').replace(/,/g, '');
    let rest = s.slice(m.index + m[0].length);
    // "10–15°": the first number shares the unit after the second.
    const range = /^\s*(?:–|-|to|and)\s*\d+(?:\.\d+)?/.exec(rest);
    const own = UNITS.find(([re]) => re.test(rest));
    if (!own && range) rest = rest.slice(range[0].length);
    out.push({ v: Number(raw), unit: (own ?? UNITS.find(([re]) => re.test(rest)))?.[1] ?? '', dp: raw.split('.')[1]?.length ?? 0 });
  }
  return out;
}

/** The numbers in `text` that are not in `known`. Rounding a known number is fine; changing its unit is not. */
export function strangers(text: string, known: Num[]): number[] {
  // List markers ("1." or "2)") count the points, not the player.
  const body = text.replace(/^\s*\d{1,2}[.)]\s+/gm, '');
  return numbers(body).filter((n) => !known.some((k) => (n.unit === '' || k.unit === n.unit)
    && (Math.abs(Math.abs(k.v) - Math.abs(n.v)) < 1e-9 || (n.dp < k.dp && Number(Math.abs(k.v).toFixed(n.dp)) === Math.abs(n.v))))).map((n) => n.v);
}

/**
 * Checks a reply as it streams in. Text is held back until its sentence is finished and checked, so a
 * made-up number is never on screen, not even for a moment.
 */
export class Guard {
  private known: Num[];
  private held = '';
  private thinking = false;
  text = '';
  dropped = 0;
  private veto: (s: string) => boolean;
  /** `veto` rejects a sentence for a reason other than its numbers. */
  constructor(sheet: string, veto: (s: string) => boolean = () => false) { this.known = numbers(sheet); this.veto = veto; }

  push(piece: string): string {
    this.held += piece;
    this.unthink();
    // A sentence ends at a line break, or at . ! ? followed by a space (so not inside 2.97).
    for (let m; (m = /^[\s\S]*?(?:\n+|[.!?]["')*]*\s+)/.exec(this.held)); ) {
      // "1. " opens a list item: it belongs to the sentence after it.
      const marker = /^\s*\d{1,2}[.)]\s+$/.test(m[0]);
      const next = marker ? /^[\s\S]*?(?:\n+|[.!?]["')*]*\s+)/.exec(this.held.slice(m[0].length)) : null;
      if (marker && !next) break;
      this.take(this.held.slice(0, m[0].length + (next?.[0].length ?? 0)));
      this.held = this.held.slice(m[0].length + (next?.[0].length ?? 0));
    }
    return this.text;
  }

  end(): string {
    this.unthink();
    if (!this.thinking) this.take(this.held);
    this.held = '';
    return (this.text = this.text.trim());
  }

  private take(s: string) {
    if (!s) return;
    if (strangers(s, this.known).length || this.veto(s)) { this.dropped++; if (s.includes('\n') && !this.text.endsWith('\n')) this.text += '\n'; } else this.text += s;
  }

  /** Some models write notes to themselves in <think> tags; those are not for the player. */
  private unthink() {
    for (;;) {
      if (this.thinking) {
        const e = this.held.indexOf('</think>');
        if (e < 0) { this.held = this.held.slice(-8); return; }
        this.held = this.held.slice(e + 8).trimStart(); this.thinking = false;
      }
      const b = this.held.indexOf('<think>');
      if (b < 0) return;
      this.take(this.held.slice(0, b));
      this.held = this.held.slice(b + 7); this.thinking = true;
    }
  }
}
