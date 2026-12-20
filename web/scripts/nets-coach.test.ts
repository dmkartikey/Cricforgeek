// Checks for the coach: the fact sheet, the written report, the number guard and the worker protocol.
// A stand-in takes the language model's place, so nothing is downloaded and real replies are not tested here.
// Run: node --experimental-strip-types scripts/nets-coach.test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { coach, summarise } from '../src/nets/core/coach.ts';
import type { Analysis, Confidence, Metric, Rep } from '../src/nets/core/types.ts';
import { buildFacts, PLAIN, sheetText } from '../src/nets/coach/facts.ts';
import { Guard, numbers, strangers } from '../src/nets/coach/guard.ts';
import { askCoach, ChatEngine, prompt, support } from '../src/nets/coach/llm.ts';
import { RECORDS, tryingChat } from '../src/nets/coach/models.ts';
import { serve, type Model, type Msg } from '../src/nets/coach/protocol.ts';
import { quickAnswer, suggestions } from '../src/nets/coach/quick.ts';
import { plan, reportText, writeReport } from '../src/nets/coach/report.ts';
import { praisesFault, route, type Route } from '../src/nets/coach/route.ts';
import type { Session } from '../src/nets/history.ts';

const met = (key: string, label: string, value: number, text: string, conf: Confidence, band?: [number, number], at = 3.7): Metric =>
  ({ key, label, value, text, conf, at, help: '', band: band && { lo: band[0], hi: band[1], label: 'x' } });
const ball = (n: number, knee: number, stride: number): Rep => ({ n, events: [], kind: 'Front-on action', metrics: [
  met('kneeBR', 'Front knee at release', knee, `${knee}°`, 'high', [160, 185], n + 0.7),
  met('kneeFlex', 'Front knee give after landing', 22, '22° · bends', 'medium', [0, 10], n + 0.5),
  met('stride', 'Delivery stride', stride, `${Math.round(stride * 100)}% of height`, 'medium', [0.7, 0.9], n + 0.3),
  met('trunkFlex', 'Trunk drive from landing to release', 30, '30°', 'high', [20, 50]),
  met('releaseH', 'Release height', 0.97, '97% of height', 'low', [1.1, 1.3]),
], missing: [{ key: 'scr', label: 'Shoulder counter-rotation', why: 'Needs a camera behind the bowler.' }] });
const analysis = (reps: Rep[], over: Partial<Analysis> = {}): Analysis => {
  const stats = new Map<string, number[]>();
  for (const r of reps) for (const m of r.metrics) stats.set(m.key, [...(stats.get(m.key) ?? []), m.value]);
  return { role: 'bowl', view: 'side', viewAuto: true, hand: 'R', handAuto: true, reps, findings: coach('bowl', reps),
    quality: { fps: 60, found: 0.99, vis: 0.9, size: 0.7, issues: ['The camera angle was a guess.'], grade: 'high' },
    consistency: reps.length < 2 ? [] : [...stats].map(([key, v]) => { const m = v.reduce((a, b) => a + b) / v.length; return { key, label: reps[0].metrics.find((x) => x.key === key)!.label, mean: m, sd: Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (v.length - 1)), text: '', n: v.length }; }),
    ...over };
};
const saved = (a: Analysis, at: string): Session => ({ id: at, at, label: 'x', role: a.role, view: a.view, hand: a.hand, reps: a.reps.length, grade: a.quality.grade,
  m: Object.fromEntries([...summarise(a.reps)].map(([k, x]) => [k, { v: x.value, t: x.text, l: x.label }])) });

const now = analysis([ball(1, 146, 0.8), ball(2, 140, 0.82), ball(3, 148, 0.81)]);
// The coaching rules may leave out faults seen only in rough numbers; one that gets through must stay marked.
now.findings = [...now.findings.filter((x) => x.id !== 'release'), { id: 'release', level: 'watch', title: 'Low release point', detail: 'The ball leaves your hand at 97% of your height.', basis: ['releaseH'], at: 1.7 }];
const f = buildFacts(now);

// Every measurement the analysis can make has a plain meaning.
for (const file of ['bowling', 'batting']) {
  const src = readFileSync(new URL(`../src/nets/core/${file}.ts`, import.meta.url), 'utf8');
  const keys = new Set([...src.matchAll(/key: '(\w+)', label: '/g)].map((m) => m[1]));
  assert.ok(keys.size > 10, `${file}: keys found`);
  for (const k of keys) assert.ok(PLAIN[k], `${file}: "${k}" needs a plain meaning`);
}

// Fact sheet.
{
  const knee = f.facts.find((x) => x.key === 'kneeBR')!;
  assert.equal(knee.text, '146°', 'the typical ball');
  assert.deepEqual(knee.range, { lo: '140°', hi: '148°', n: 3 });
  assert.equal(knee.verdict, 'Below the range coaches look for');
  assert.equal(knee.at, 1.7, 'the time of the ball the number came from');
  assert.equal(f.faults[0].id, 'knee');
  assert.ok(f.faults.find((x) => x.id === 'release')!.rough, 'a fault seen only in a rough number is marked');
  assert.deepEqual(f.missing.map((m) => m.label), ['Shoulder counter-rotation'], 'missing stays missing, once');
  assert.equal(f.facts.some((x) => x.key === 'scr'), false);
  assert.equal(f.steady!.least, 'Front knee at release');
  const s = sheetText(f, plan(f));
  assert.match(s, /Release height: 97% of height \(rough reading, treat as a guess/);
  assert.match(s, /NOT MEASURED: Shoulder counter-rotation/);
  assert.doesNotMatch(JSON.stringify(buildFacts(analysis([ball(1, 170, 0.8)]))), /fastest bowlers/, 'no comparing with other bowlers');
  assert.ok(sheetText(f, plan(f), 1500).length <= 1500, 'fits its budget');
}

// Written report.
{
  const r = writeReport(f), t = reportText(r);
  assert.match(r.summary, /You bowled 3 deliveries, filmed from the side\..*Best part: strong trunk drive\..*work on first: front leg gives way\./);
  const work = r.sections.find((s) => s.id === 'work-on')!;
  assert.equal(work.items.length, 1, 'rough faults are not given as things to fix');
  assert.ok(work.items[0].drill && work.items[0].at != null);
  assert.match(t, /do not act on it yet: low release point/);
  assert.match(t, /Shoulder counter-rotation: not measured/);
  assert.equal(reportText(writeReport(buildFacts(now))), t, 'the same session always reads the same');
  assert.deepEqual(strangers(t, numbers(sheetText(f, plan(f)) + JSON.stringify(f))), [], 'no number in the report that is not a fact');
  for (const bad of [/undefined/, /NaN/, /null/, /\.\./]) assert.doesNotMatch(t, bad);
  const none = writeReport(buildFacts(analysis([])));
  assert.match(none.summary, /nothing to coach yet/);
  assert.deepEqual(none.sections.map((s) => s.id), ['sure']);
  // A safety finding always leads, and sends the player to a coach.
  const mixed = analysis([{ n: 1, events: [], metrics: [met('scr', 'Shoulder counter-rotation', 42, '42°', 'high', [0, 30]), met('headFall', 'Head outside front foot at release', 0.2, '20% of height', 'high', [-0.05, 0.1])] }], { view: 'behind' });
  const m = writeReport(buildFacts(mixed));
  assert.match(m.summary, /Most important: signs of a mixed action\. Please have a coach look/);
  assert.match(plan(buildFacts(mixed))[0], /qualified coach/);
}

// Progress against the last like session.
{
  const then = saved(analysis([ball(1, 131, 0.81), ball(2, 131, 0.81)]), '2026-12-01T10:00:00Z');
  const older = saved(analysis([ball(1, 120, 0.81)]), '2026-11-01T10:00:00Z');
  const side = { ...then, id: 'b', view: 'behind' as const, at: '2026-12-10T10:00:00Z' };
  const p = buildFacts(now, [older, side, saved(now, '2026-12-20T10:00:00Z'), then]);
  assert.equal(p.last!.when, '1 Dec 2026', 'the newest session from the same angle, never this one');
  const c = (k: string) => p.last!.changes.find((x) => x.key === k);
  assert.equal(c('kneeBR')!.trend, 'better');
  assert.equal(c('stride')!.trend, 'same');
  assert.equal(c('releaseH'), undefined, 'rough numbers are not compared');
  assert.deepEqual(p.last!.focus, { title: 'Front leg gives way', gone: false });
  assert.equal(p.otherPast, 1);
  assert.equal(buildFacts(analysis([ball(1, 170, 0.8)]), [then]).last!.focus!.gone, true);
  assert.match(reportText(writeReport(p)), /Moving the right way: 131° then, 146° now/);
  assert.equal(buildFacts(now, [saved(now, '2026-12-20T10:00:00Z')]).last, undefined);
}

// Number guard.
{
  const known = numbers('Front knee: 146° at 3.70 s. Release height 97% of height. Stride 1.52 m.');
  const ok = (s: string) => assert.deepEqual(strangers(s, known), [], s), bad = (s: string) => assert.ok(strangers(s, known).length, s);
  ok('Your knee was 146 degrees.'); ok('At 3.7 seconds.'); ok('About 97 percent.'); ok('1. Keep tall.\n2) Stay firm.'); ok('One thing to fix.'); ok('A stride of 1.5 metres.');
  bad('Your knee was 150°.'); bad('97° at release.'); bad('It was 146%.'); bad('You bowl at 120 km/h.'); bad('That is twenty degrees off.'); bad('Between 146-160°.'); bad('You bowled 12 balls.'); bad('At 3.75 s.');
  const g = new Guard('Knee 146°. Height 97%.');
  const shown: string[] = [];
  for (const p of '<think>maybe 155°?</think>Your knee was 146° there. It should be 1'.match(/.{1,5}/gs)!) shown.push(g.push(p));
  for (const p of '70°. Keep it firm! Your height was 97%'.match(/.{1,3}/gs)!) shown.push(g.push(p));
  assert.equal(g.end(), 'Your knee was 146° there. Keep it firm! Your height was 97%');
  assert.equal(g.dropped, 1);
  assert.ok(shown.every((s) => !/17|155|think/.test(s)), 'a made-up number is never shown, even while streaming');
}

// Quick answers.
{
  for (const s of suggestions(f)) assert.ok(quickAnswer(f, s.q), s.q);
  assert.match(quickAnswer(f, 'what does my release height mean?')!, /97% of height \(rough reading/);
  assert.match(quickAnswer(f, 'was my shoulder counter-rotation ok')!, /was not measured/);
  assert.equal(quickAnswer(f, 'who will win the world cup'), null);
}

// Who answers what. Each of these went wrong when a real small model was left to answer alone.
{
  const sheet = (q: string, re: RegExp, ff = f, aa = now) => { const r = route(ff, aa, q); assert.equal(r.by, 'sheet', q); assert.match((r as { text: string }).text, re, q); };
  sheet('My lower back hurts after nets. What is wrong with it?', /doctor or physio/);
  sheet('my knee is sore, how do I fix it', /doctor or physio/);
  sheet('How do I compare to Bumrah?', /only compare you with yourself/);
  sheet('How fast am I bowling in km/h?', /Ball speed is not measured/);
  sheet('Which delivery was best?', /Delivery \d was closest|stood out/);
  sheet('Plan my 30 minute net on Tuesday', /^1\. /);
  sheet('Give me a drill for my front leg', /Front leg gives way/);
  sheet('Was my shoulder rotation ok?', /not measured/);
  sheet('Was that a good length?', /only follows your body/);
  sheet('Am I improving?', /no earlier session/);
  sheet('Did I do well with my grip?', /cannot tell that/);
  const none = analysis([]); sheet('How is my knee?', /No delivery was found/, buildFacts(none), none);
  const swing = (n: number): Rep => ({ n, events: [], metrics: [met('headFoot', 'Head over front foot (sideways)', 0.2, '20% of height', 'medium', [-0.05, 0.1]), met('handSpeed', 'Peak hand speed', 1.8, '1.8 heights/s', 'low')] });
  const bat = analysis([swing(1), swing(2)], { role: 'bat', view: 'front', findings: coach('bat', [swing(1), swing(2)]) }), bf = buildFacts(bat);
  sheet('How fast was my bat speed in km/h?', /Bat speed is not measured.*1\.8 heights/, bf, bat);
  sheet('What was my stride length and is it good?', /stride length was not measured/, bf, bat);
  sheet('Which of my shots was the best and why?', /at least three shots/, bf, bat);
  const head = route(bf, bat, 'Why is my head falling to the side, and how do I stop it?') as Extract<Route, { by: 'model' }>;
  assert.equal(head.by, 'model'); assert.match(head.draft, /Head outside the line/);
  assert.ok(praisesFault('Your head position is a good habit.', head.faulty));
  assert.ok(!praisesFault('A good way to keep your head over the ball is to step onto the tape.', head.faulty));
  sheet('How do I play the reverse sweep?', /only talk about this session/, bf, bat);
  assert.equal(tryingChat(''), false, 'the model is not offered to players'); assert.ok(tryingChat('?chat=try'));
}

// Worker protocol with a stand-in model.
const pair = (model: Model) => {
  const { port1, port2 } = new MessageChannel();
  serve(port2 as never, model);
  return () => Object.assign(port1, { terminate: () => { port1.close(); } }) as never;
};
{
  let seen: Msg[] = [], halted = false;
  const fake: Model = {
    async load(_f16, p) { p(0.5, ''); p(1, ''); },
    async *reply(m) { seen = m; for (const x of ['Your knee was 1', '46°. Aim for ', '175°. ', 'Stay tall.']) yield x; },
    stop() { halted = true; }, async remove() {},
  };
  const e = new ChatEngine(pair(fake)), fr: number[] = [];
  await e.load(true, (x) => fr.push(x));
  assert.ok(e.ready); assert.deepEqual(fr, [0.5, 1]);
  const ask = route(f, now, 'Why does my front knee bend and how do I fix it?') as Extract<Route, { by: 'model' }>;
  assert.equal(ask.by, 'model'); assert.match(ask.brief, /Front leg gives way/);
  // The stand-in makes up 175, so the checked answer is given instead.
  assert.deepEqual(await askCoach(e, ask, 'How was my knee?', () => {}), { text: ask.draft, from: 'sheet', stopped: false });
  assert.equal(seen[0].role, 'system'); assert.ok(seen.at(-1)!.content.includes(ask.brief)); assert.match(seen.at(-1)!.content, /How was my knee\?/);
  const says = (t: string) => askCoach({ ask: async (_m, on) => on(t) }, ask, 'x', () => {});
  const fair = 'Your front leg gives way as you let the ball go. Keep it firm and bowl over the top of it.';
  assert.deepEqual(await says(fair), { text: fair, from: 'model', stopped: false });
  assert.equal((await says(`${fair} Your front knee is in a great position.`)).from, 'sheet', 'praise for the fault is never shown');
  assert.equal((await says('')).text, ask.draft);
  e.close();

  const slow: Model = { ...fake, async *reply() { halted = false; yield 'Stay tall. '; while (!halted) await new Promise((x) => setTimeout(x, 2)); yield 'More.'; } };
  const s = new ChatEngine(pair(slow)), a = new AbortController();
  await s.load(false, () => {});
  const cut = await askCoach(s, ask, 'x', (t) => { if (t) a.abort(); }, a.signal);
  assert.deepEqual(cut, { text: 'Stay tall.', from: 'model', stopped: true });
  assert.ok(halted, 'the model is told to stop');
  await s.ask([], () => {}, AbortSignal.timeout(20)).catch((x) => assert.equal(x.name, 'AbortError')); // still usable
  s.close();

  const shut = new ChatEngine(pair({ ...fake, async *reply() { await new Promise(() => {}); yield ''; } }));
  await shut.load(true, () => {});
  setTimeout(() => shut.close(), 5);
  assert.equal((await askCoach(shut, ask, 'x', () => {})).stopped, true, 'closing mid-answer ends the wait');

  const broken = new ChatEngine(pair({ ...fake, load: async () => { throw new Error('hash does not match'); } }));
  await assert.rejects(broken.load(true, () => {}), /hash does not match/);
  assert.equal(broken.ready, false); broken.close();
  const hang = new ChatEngine(pair({ ...fake, load: () => new Promise(() => {}) })), h = new AbortController();
  setTimeout(() => h.abort(), 5);
  await assert.rejects(hang.load(true, () => {}, h.signal), { name: 'AbortError' });
}

// Prompt size, device checks and pinning.
{
  const r = route(f, now, 'How do I fix my front knee?') as Extract<Route, { by: 'model' }>;
  assert.ok(prompt(r, 'q'.repeat(9000)).reduce((n, m) => n + m.content.length, 0) < 11000, 'fits a 4,096-token window');
  assert.equal((await support({})).ok, false);
  assert.equal((await support({ gpu: { requestAdapter: async () => null } })).ok, false);
  assert.deepEqual(await support({ gpu: { requestAdapter: async () => ({ features: new Set(['shader-f16']) }) } }), { ok: true, f16: true });
  for (const r of Object.values(RECORDS)) { assert.match(r.model, /\/resolve\/[0-9a-f]{40}\/$/); assert.match(r.model_lib, /\/[0-9a-f]{40}\//); assert.match(r.integrity.model_lib, /^sha256-/); }
}
console.log('net coach checks passed');
if (process.argv.includes('--show')) console.log(reportText(writeReport(f)), '\n\n', sheetText(f, plan(f)));
