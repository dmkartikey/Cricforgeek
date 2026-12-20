// Answers that need no language model: the suggested questions, and any question that names a measurement.
import { SURE, type Fact, type Facts } from './facts.ts';
import { plan } from './report.ts';

export type Suggestion = { id: 'first' | 'good' | 'drill' | 'sure' | 'last' | 'plan' | 'worst'; q: string };

export function suggestions(f: Facts): Suggestion[] {
  if (!f.reps) return [{ id: 'sure', q: 'How should I film it next time?' }];
  const out: Suggestion[] = [{ id: 'first', q: 'What should I fix first, and why?' }, { id: 'drill', q: 'Give me a drill for it' }, { id: 'good', q: 'What did I do well?' }];
  if (f.last) out.push({ id: 'last', q: 'Am I getting better?' });
  out.push({ id: 'plan', q: 'What should my next session look like?' }, { id: 'sure', q: 'How far can I trust these numbers?' });
  return out;
}

const explain = (x: Fact) => `${x.label}: ${x.text} (${SURE[x.conf]}). ${x.plain}${x.range ? ` It went from ${x.range.lo} to ${x.range.hi} across your session.` : ''}${x.verdict ? ` ${x.verdict}.` : ''}`;
const SMALL = new Set('the and for with your you was are how why what does mean from this that when against into about after before between'.split(' '));
const words = (s: string) => s.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2 && !SMALL.has(w));

/** An answer from the fact sheet, or null when the question needs the language model. */
export function quickAnswer(f: Facts, question: string, id?: Suggestion['id']): string | null {
  const main = f.faults.find((x) => !x.rough), good = f.strengths.filter((x) => !x.rough);
  const which = id ?? suggestions(f).find((s) => s.q.toLowerCase() === question.trim().toLowerCase())?.id;
  switch (which) {
    case 'first': return main ? `${main.title}. ${main.detail}` : 'Nothing clearly wrong showed up in this clip, so there is no single thing to fix. Film more of them from the same spot to see how repeatable you are.';
    case 'drill': return main?.drill ? `For "${main.title}": ${main.drill}` : 'There is no fault here that needs a drill. Keep your normal practice going.';
    case 'good': return good.length ? good.map((x) => `${x.title}. ${x.detail}`).join('\n') : 'No clear strength stood out in the parts this camera angle can measure. That does not mean there were none.';
    case 'plan': return plan(f).map((p, i) => `${i + 1}. ${p}`).join('\n');
    case 'last': {
      if (!f.last) return 'There is no earlier session filmed from the same angle to compare with. Save this one, and the next will be compared with it.';
      const m = f.last.changes.filter((c) => c.trend !== 'same');
      const head = f.last.focus ? (f.last.focus.gone ? `Yes on your main point: "${f.last.focus.title}" did not show up today.` : `Your main point from ${f.last.when}, "${f.last.focus.title}", is still there.`) : '';
      const say = { better: 'the right way', worse: 'the wrong way', changed: 'different', same: '' };
      return [head, ...m.map((c) => `${c.label}: ${c.before} then, ${c.now} now (${say[c.trend]}).`), m.length ? '' : `Your clear readings are about the same as on ${f.last.when}.`].filter(Boolean).join('\n');
    }
    case 'sure': return [`Clip quality: ${SURE[f.grade]}.`, ...f.issues, f.facts.some((x) => x.conf === 'low') ? `Treat these as guesses: ${f.facts.filter((x) => x.conf === 'low').map((x) => x.label.toLowerCase()).join(', ')}.` : ''].filter(Boolean).join('\n');
  }
  // A question that names a measurement: the one sharing most words, if it is a clear match.
  const q = new Set(words(question));
  const hit = f.facts.map((x) => { const w = words(x.label); return { x, n: w.filter((y) => q.has(y)).length, of: w.length }; })
    .filter((h) => h.n >= Math.min(2, h.of)).sort((a, b) => b.n - a.n || a.of - b.of)[0];
  if (hit) return explain(hit.x);
  const gone = f.missing.find((m) => { const w = words(m.label); return w.filter((y) => q.has(y)).length >= Math.min(2, w.length); });
  return gone ? `${gone.label} was not measured. ${gone.why}` : null;
}
