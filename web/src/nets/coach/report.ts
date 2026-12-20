// The written session report. Every sentence is built from the fact sheet by fixed rules, so it needs no
// language model, works offline and reads the same every time for the same session.
import { SURE, type Facts } from './facts.ts';

export type Item = { head?: string; text: string; drill?: string; at?: number; tone?: 'good' | 'fix' | 'watch' | 'safety'; rough?: boolean };
export type Section = { id: 'went-well' | 'work-on' | 'steady' | 'last-time' | 'plan' | 'sure'; title: string; intro?: string; items: Item[]; ordered?: boolean };
export type Report = { summary: string; sections: Section[] };

const low = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const count = (f: Facts) => `${f.reps} ${f.reps === 1 ? f.one : f.many}`;
const list = (x: string[]) => (x.length < 2 ? x.join('') : `${x.slice(0, -1).join(', ')} and ${x[x.length - 1]}`);

/** How many points to work on at once. More than this and nothing gets practised. */
const FOCUS = 2;

/** What to do next, in order. Also goes on the language model's sheet so it plans the same way. */
export function plan(f: Facts): string[] {
  if (!f.reps) return [];
  const todo = f.faults.filter((x) => !x.rough), main = todo.find((x) => x.level !== 'safety');
  const out: string[] = [];
  if (todo.some((x) => x.level === 'safety')) out.push('Before changing anything, show this session to a qualified coach. Until then keep your bowling load steady, and stop if your back hurts.');
  if (main) {
    out.push(`Next session, first 10 minutes: only "${main.title}".${main.drill ? ` ${main.drill}` : ''} Go slowly; do not worry about where the ball goes.`);
    out.push(`Then ${f.role === 'bowl' ? 'bowl' : 'bat'} normally with only that one point in mind. Leave the rest alone for now.`);
    const second = todo.filter((x) => x !== main && x.level !== 'safety')[0];
    out.push(second ? `When the first point holds up on film two sessions running, move on to "${second.title}".` : 'When it holds up on film two sessions running, pick the next point together with the coach below.');
  } else {
    out.push(`Keep doing what you are doing, and film at least 6 ${f.many} next time so the report can show how repeatable you are.`);
  }
  out.push(`Film again ${f.view}, from the same spot, and save the session. That is what lets this page show whether it is working.`);
  return out;
}

export function writeReport(f: Facts): Report {
  if (!f.reps) {
    return {
      summary: `No ${f.one} could be read in this clip, so there is nothing to coach yet. The notes below say what to change when you film again.`,
      sections: [{ id: 'sure', title: 'How to get a reading next time', items: f.issues.map((text) => ({ text })) }],
    };
  }
  const sure = f.faults.filter((x) => !x.rough), good = f.strengths.filter((x) => !x.rough);
  const maybe = [...f.faults, ...f.strengths].filter((x) => x.rough);
  const main = sure.find((x) => x.level === 'safety') ?? sure[0];

  const s: string[] = [`You ${f.role === 'bowl' ? 'bowled' : 'played'} ${count(f)}, filmed ${f.view}.`];
  if (f.kinds.length) s.push(`${f.role === 'bat' ? 'Shots read from your movement' : 'Action read from your movement'}: ${list(f.kinds.map((k) => (f.reps > 1 ? `${low(k.kind)} (${k.n})` : low(k.kind))))}.`);
  if (good[0]) s.push(`Best part: ${low(good[0].title)}.`);
  if (main) s.push(main.level === 'safety' ? `Most important: ${low(main.title)}. Please have a coach look at it.` : `The one thing to work on first: ${low(main.title)}.`);
  else s.push('Nothing clearly wrong showed up.');
  if (f.last?.focus) s.push(f.last.focus.gone ? `Last time's main point (${low(f.last.focus.title)}) did not show up today.` : `Last time's main point (${low(f.last.focus.title)}) is still there.`);

  const sections: Section[] = [];
  sections.push({ id: 'went-well', title: 'What went well', items: good.length
    ? good.map((x) => ({ head: x.title, text: x.detail, at: x.at, tone: 'good' as const }))
    : [{ text: 'No clear strength stood out in the parts this camera angle can measure. That does not mean there were none.' }] });

  if (sure.length) {
    sections.push({ id: 'work-on', title: 'What to work on', intro: sure.length > FOCUS ? 'In order. Start with the first; the rest can wait.' : undefined, ordered: sure.length > 1,
      items: sure.map((x) => ({ head: x.title, text: x.detail, drill: x.drill, at: x.at, tone: x.level as Item['tone'] })) });
  }

  if (f.steady) sections.push({ id: 'steady', title: 'How repeatable you were', items: [{
    text: `Across your ${f.many}, "${f.steady.most}" was the most alike from one to the next, and "${f.steady.least}" changed the most. The more alike your ${f.many} are, the easier it is to trust your technique when you are tired.` }] });

  if (f.last) {
    const moved = f.last.changes.filter((c) => c.trend !== 'same'), same = f.last.changes.filter((c) => c.trend === 'same');
    const word = { better: 'Moving the right way', worse: 'Moving the wrong way', changed: 'Different', same: '' };
    const items: Item[] = moved.map((c) => ({ head: c.label, text: `${word[c.trend]}: ${c.before} then, ${c.now} now.`, tone: c.trend === 'better' ? 'good' : c.trend === 'worse' ? 'fix' : 'watch' }));
    if (same.length) items.push({ text: `About the same: ${list(same.map((c) => low(c.label)))}.` });
    if (!items.length) items.push({ text: 'None of the clear readings appear in both sessions, so there is nothing fair to compare yet.' });
    sections.push({ id: 'last-time', title: `Since ${f.last.when}`, items });
  }

  sections.push({ id: 'plan', title: 'Your plan for the next sessions', ordered: true, items: plan(f).map((text) => ({ text })) });

  const items: Item[] = f.issues.map((text) => ({ text }));
  if (maybe.length) items.push({ text: `Seen, but only from rough readings, so do not act on ${maybe.length === 1 ? 'it' : 'them'} yet: ${list(maybe.map((x) => low(x.title)))}.` });
  const rough = f.facts.filter((x) => x.conf === 'low');
  if (rough.length) items.push({ text: `Rough readings in this clip: ${list(rough.map((x) => low(x.label)))}.` });
  for (const m of f.missing) items.push({ head: `${m.label}: not measured`, text: m.why });
  if (f.otherPast && !f.last) items.push({ text: 'Your saved sessions were filmed from another angle or with the other hand, so they are not compared with this one.' });
  sections.push({ id: 'sure', title: 'How sure this is', intro: `Clip quality: ${SURE[f.grade]}. Everything here comes from one camera, so use it to spot patterns, not to settle small differences.`, items });
  return { summary: s.join(' '), sections };
}

/** The report as plain text, for copying or sharing. */
export function reportText(r: Report): string {
  const out = [r.summary];
  for (const s of r.sections) {
    if (!s.items.length && !s.intro) continue;
    out.push('', s.title.toUpperCase());
    if (s.intro) out.push(s.intro);
    s.items.forEach((x, i) => {
      out.push(`${s.ordered ? `${i + 1}.` : '-'} ${x.head ? `${x.head}${/[:.]$/.test(x.head) ? '' : '.'} ` : ''}${x.text}`);
      if (x.drill) out.push(`  Drill: ${x.drill}`);
    });
  }
  return out.join('\n');
}
