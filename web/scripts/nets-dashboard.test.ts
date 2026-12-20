// Checks for the session dashboard and the progress view: the statistics, what is saved, and above all
// that a change is called progress only when it is bigger than normal variation.
// Run: node --experimental-strip-types scripts/nets-dashboard.test.ts
import assert from 'node:assert/strict';
import type { Analysis, Confidence, Metric, Rep } from '../src/nets/core/types.ts';
import { clock, fmt, fmtRange, kindsOf, median, momentOf, rowsOf, sd, standouts, totals } from '../src/nets/dashboard/stats.ts';
import { compare, groupsOf, trendsOf, workOf, changeText, sharedHeight, aimText } from '../src/nets/dashboard/trends.ts';

/** Stand-in for the browser's storage, with a size limit and a switch that blocks it. */
const box = new Map<string, string>();
let room = Infinity, blocked = false;
(globalThis as unknown as { localStorage: unknown }).localStorage = {
  getItem: (k: string) => { if (blocked) throw new Error('blocked'); return box.get(k) ?? null; },
  setItem: (k: string, v: string) => { if (blocked || v.length > room) throw new Error('QuotaExceededError'); box.set(k, v); },
};
const { loadHistory, saveSession, trySave, removeSession, toSession } = await import('../src/nets/history.ts');

const metric = (key: string, value: number, conf: Confidence = 'high', more: Partial<Metric> = {}): Metric => ({ key, label: key, value, text: `t${value}`, conf, help: `About ${key}`, ...more });
const knee = (v: number, c: Confidence = 'high') => metric('kneeBR', v, c, { label: 'Front knee at release', band: { lo: 160, hi: 185, label: 'braced' } });
const rep = (n: number, metrics: Metric[], more: Partial<Rep> = {}): Rep => ({ n, metrics, events: [{ key: 'bfc', label: 'Back foot', t: n * 10 - 1, i: 0 }, { key: 'br', label: 'Release', t: n * 10, i: 0 }], ...more });
const session = (reps: Rep[], more: Partial<Analysis> = {}): Analysis => ({
  role: 'bowl', view: 'side', viewAuto: true, hand: 'R', handAuto: true, reps, consistency: [], findings: [],
  quality: { fps: 60, found: 1, vis: 0.9, size: 0.6, issues: [], grade: 'high' }, ...more,
});

// Statistics
assert.equal(median([3, 1, 2]), 2);
assert.equal(median([1, 2, 3, 4]), 2.5);
assert.ok(Math.abs(sd([2, 4, 4, 4, 5, 5, 7, 9]) - 2.138) < 0.001);
assert.ok(Number.isNaN(sd([5])), 'one ball has no spread');
assert.equal(fmt('kneeBR', 151.6), '152°');
assert.equal(fmt('kneeBR', -0.2), '0°', 'no minus zero');
assert.equal(fmt('stride', 0.8), '80% of height');
assert.equal(fmt('stride', 0.8, 1.75), '140 cm');
assert.equal(fmt('setSync', -64), '−64 ms');
assert.equal(fmt('runup', 3, 1.8), '19.4 km/h');
assert.equal(fmt('stride', NaN), 'not measured');
assert.equal(fmtRange('headFoot', 0, 0.07), '0 to 7% of height'); assert.equal(fmtRange('sep', 0, 30), '0° to 30°');
assert.equal(rowsOf(session([1, 2, 3].map((n) => rep(n, [knee(150, 'low')]))))[0].steady, null, 'rough readings are never called repeatable');
assert.equal(clock(754.6), '12:35');

// Rows: gaps stay gaps, and the two meanings of one key stay apart
{
  const a = session([
    rep(1, [knee(150), metric('stride', 0.8, 'high', { label: 'Stride' })]),
    rep(2, [knee(154, 'low'), metric('stride', -0.3, 'high', { label: 'Step back' })]),
    rep(3, [metric('stride', 0.9, 'high', { label: 'Stride' })], { missing: [{ key: 'kneeBR', label: 'Front knee at release', why: 'Hidden behind the pad' }, { key: 'armAngle', label: 'Arm at release', why: 'Blurred' }] }),
    rep(4, [knee(170)]),
  ]);
  const rows = rowsOf(a), k = rows.find((r) => r.key === 'kneeBR')!;
  assert.equal(k.n, 3); assert.equal(k.mid, 154); assert.equal(k.text, '154°'); assert.equal(k.inBand, 1);
  assert.equal(k.cells[2].value, null, 'a missing ball is missing, not zero');
  assert.equal(k.cells[2].text, 'Not measured'); assert.equal(k.cells[2].why, 'Hidden behind the pad');
  assert.equal(k.conf, 'high', 'one rough ball does not make the whole row rough');
  const stride = rows.filter((r) => r.key === 'stride');
  assert.deepEqual(stride.map((r) => [r.label, r.n]), [['Stride', 2], ['Step back', 1]]);
  assert.ok(Math.abs(stride[0].mid! - 0.85) < 1e-9, 'a step back does not drag the stride down');
  assert.equal(stride[0].sd, null, 'two balls are not enough for a spread');
  const arm = rows.find((r) => r.key === 'armAngle')!;
  assert.equal(arm.n, 0); assert.equal(arm.mid, null); assert.equal(arm.text, 'Not measured');
  const t = totals(a, rows);
  assert.equal(t.over, 30);
  assert.deepEqual([t.taken, t.possible], [6, 12], 'a stride and a step back are one measurement');
  assert.deepEqual([t.hit, t.of, t.rough], [1, 2, 1], 'the rough ball is not scored against the range');
  assert.equal(momentOf(a.reps[0]), 10, 'listed at release');
}

// Best and least typical
{
  const ball = (n: number, kneeV: number, d = 0) => rep(n, [knee(kneeV), metric('sep', 10 + d, 'high', { band: { lo: 0, hi: 30, label: 'aligned' } }), metric('sideBend', 20 + d, 'high', { band: { lo: 0, hi: 35, label: 'moderate' } })]);
  const a = session([ball(1, 150), ball(2, 152, 1), ball(3, 165, 2), ball(4, 151, 1), ball(5, 120, 45)]);
  const { best, odd } = standouts(rowsOf(a), a.reps);
  assert.deepEqual(best, { n: 3, hit: 3, of: 3 });
  assert.equal(odd!.n, 5); assert.equal(odd!.reasons.length, 2);
  const same = session([1, 2, 3, 4, 5].map((n) => ball(n, 150 + (n % 2))));
  assert.deepEqual(standouts(rowsOf(same), same.reps), { best: null, odd: null }, 'nothing stands out when every ball is alike');
  const two = session([ball(1, 150), ball(2, 170)]);
  assert.deepEqual(standouts(rowsOf(two), two.reps), { best: null, odd: null }, 'two balls are too few');
}
assert.deepEqual(kindsOf([rep(1, [], { kind: 'Back foot' }), rep(2, []), rep(3, [], { kind: 'Front foot' }), rep(4, [], { kind: 'Front foot' })]).map((k) => [k.kind, k.n]), [['Front foot', 2], ['Back foot', 1], [null, 1]]);
{ // nothing found at all
  const e = session([]);
  assert.deepEqual(rowsOf(e), []);
  assert.equal(totals(e, []).over, null);
}

// Saved sessions
const spread = (mid: number, d = 2) => [mid - d, mid, mid + d, mid - d, mid + d].map((v, i) => rep(i + 1, [knee(v)]));
const told: Analysis['findings'] = [{ id: 'knee', level: 'fix', title: 'Front leg gives way', detail: 'x', basis: ['kneeFlex', 'kneeBR'], drill: 'Brace' }];
{
  const s = toSession(session(spread(150), { findings: told, heightM: 1.8 }), 'Bowling');
  assert.equal(s.m.kneeBR.v, 150); assert.equal(s.m.kneeBR.n, 5); assert.equal(s.m.kneeBR.r!.length, 5);
  assert.deepEqual(s.m.kneeBR.b, [160, 185, 'braced']);
  assert.equal(s.f![0].id, 'knee');

  // An old session, an entry from some other version, and a new save: none may be lost.
  const old = { id: 'old1', at: '2026-11-01T10:00:00.000Z', label: 'Bowling 01/11/2026', role: 'bowl', view: 'side', hand: 'R', reps: 1, grade: 'medium', m: { kneeBR: { v: 148, t: '148°', l: 'Front knee at release' } } };
  box.set('cfg.nets.v1', JSON.stringify([old, { odd: true }]));
  assert.deepEqual(loadHistory(), [old], 'old sessions read back exactly, unreadable ones are skipped');
  const saved = saveSession(session(spread(150)), 'Bowling');
  assert.deepEqual(loadHistory().map((x) => x.id), [saved.id, 'old1']);
  assert.equal(JSON.parse(box.get('cfg.nets.v1')!).length, 3, 'the unreadable entry is kept in storage');
  removeSession(saved.id);
  assert.deepEqual(loadHistory(), [old]);

  // Full: ball-by-ball values are given up before any session is.
  const a = saveSession(session(spread(150)), 'A');
  room = box.get('cfg.nets.v1')!.length + JSON.stringify(a).length - 20;
  const full = trySave(session(spread(151)), 'B');
  assert.equal(full.kept, true);
  assert.equal(loadHistory().length, 3);
  assert.equal(loadHistory().find((x) => x.id === a.id)!.m.kneeBR.r, undefined);
  assert.ok(loadHistory().find((x) => x.id === a.id)!.m.kneeBR.sd, 'the spread stays');
  assert.equal(loadHistory()[0].m.kneeBR.r!.length, 5, 'the newest keeps its detail');
  // No room at all: say so, keep it for this visit, and leave what was stored alone.
  room = 10;
  const before = box.get('cfg.nets.v1');
  const none = trySave(session(spread(152)), 'C');
  assert.equal(none.kept, false);
  assert.equal(loadHistory().length, 4); assert.equal(box.get('cfg.nets.v1'), before);
  room = Infinity; removeSession(none.session.id);
  assert.equal(JSON.parse(box.get('cfg.nets.v1')!).length, 4, 'stored again once there is room');
  // Damaged storage is set aside, not written over.
  box.set('cfg.nets.v1', '[{"id":');
  assert.deepEqual(loadHistory(), []);
  saveSession(session(spread(150)), 'D');
  assert.equal(box.get('cfg.nets.v1.damaged'), '[{"id":');
  blocked = true;
  assert.equal(trySave(session(spread(150)), 'E').kept, false, 'blocked storage does not throw');
  blocked = false;
}

// Comparing
const at = (day: number, mid: number, d = 2, more: Partial<Analysis> = {}) => toSession(session(spread(mid, d), more), `Day ${day}`, `2026-12-${String(day).padStart(2, '0')}T10:00:00.000Z`, `d${day}`);
{
  const k = (s: ReturnType<typeof at>) => s.m.kneeBR;
  assert.equal(compare('kneeBR', k(at(1, 145)), k(at(2, 165))).verdict, 'better');
  assert.equal(compare('kneeBR', k(at(1, 165)), k(at(2, 145))).verdict, 'worse');
  assert.equal(compare('kneeBR', k(at(1, 165)), k(at(2, 175))).verdict, 'changed', 'inside the range both times');
  const near = compare('kneeBR', k(at(1, 150)), k(at(2, 154)));
  assert.equal(near.verdict, 'same', '4° is less than a camera can tell'); assert.match(near.why, /one camera/);
  const wide = compare('kneeBR', k(at(1, 145, 14)), k(at(2, 155, 14)));
  assert.equal(wide.verdict, 'same', 'a 10° gain inside a 14° spread is not progress'); assert.match(wide.why, /ball-to-ball spread/);
  assert.equal(compare('kneeBR', { v: 140, t: '', l: 'Front knee at release' }, k(at(2, 165))).verdict, 'few', 'an old session has no spread to judge by');
  assert.equal(compare('kneeBR', { ...k(at(1, 140)), c: 'low' }, k(at(2, 165))).verdict, 'rough');
  assert.equal(compare('stride', { v: 0.8, t: '', l: 'Stride' }, { v: -0.2, t: '', l: 'Step back' }).verdict, 'different');
  assert.equal(compare('kneeBR', undefined, k(at(1, 150))).verdict, 'missing');
  const m = (v: number) => ({ v, t: '', l: 'x', sd: 1, n: 5 });
  assert.equal(compare('armAngle', m(10), m(30)).verdict, 'changed', 'no target, so no better or worse');
  assert.equal(compare('headFlow', { ...m(-0.2), sd: 0.01 }, { ...m(0.02), sd: 0.01 }).verdict, 'better');
  const over = { ...m(0), b: [10, 20, 'ok'] as [number, number, string] };
  assert.equal(compare('sep', over, { ...over, v: 31 }).verdict, 'changed', 'from too low to as much too high is not progress');
  assert.equal(changeText('kneeBR', 12), '+12°'); assert.equal(changeText('kneeBR', -12), '−12°'); assert.equal(changeText('kneeBR', 0.2), '0°');
  assert.equal(aimText('headFlow', { lo: -0.03, hi: Infinity, label: 'x' }), '−3% of height or more (x)');
}

// Groups, trends and what the player was told to work on
{
  const list = [at(9, 166), at(1, 145, 2, { findings: told }), at(5, 100, 2, { view: 'behind' }), at(6, 100, 2, { hand: 'L' }), at(3, 147, 2, { findings: told })];
  const g = groupsOf(list);
  assert.equal(g.length, 3, 'camera angle and arm are never mixed');
  assert.deepEqual(g[0].sessions.map((s) => s.id), ['d1', 'd3', 'd9'], 'oldest first, newest group first');
  const t = trendsOf(g[0]);
  assert.equal(t.length, 1); assert.equal(t[0].change.verdict, 'better'); assert.equal(t[0].points.length, 3);
  assert.equal(trendsOf(g[1]).length, 0, 'one session is not a trend');
  const w = workOf(g[0]);
  assert.equal(w.length, 1); assert.equal(w[0].since.id, 'd1'); assert.equal(w[0].state, 'better'); assert.equal(w[0].flagged, false);
  const state = (...s: ReturnType<typeof at>[]) => workOf(groupsOf(s)[0])[0].state;
  assert.equal(state(at(1, 145, 2, { findings: told })), 'one');
  assert.equal(state(at(1, 148, 2, { findings: told }), at(2, 151)), 'cleared', 'no longer flagged, but not called fixed');
  assert.equal(state(at(1, 148, 2, { findings: told }), at(2, 149, 2, { findings: told })), 'still');
  assert.equal(state(at(1, 148, 2, { findings: told }), at(2, 130, 2, { findings: told })), 'worse');
  assert.equal(state(at(1, 148, 2, { findings: told }), { ...at(2, 130), m: {} }), 'unmeasured');
  assert.equal(workOf(groupsOf([at(1, 165, 2, { findings: [{ ...told[0], level: 'good' }] })])[0]).length, 0, 'strengths are not work');
  assert.equal(sharedHeight([at(1, 150, 2, { heightM: 1.8 }), at(2, 150)]), undefined);
}
console.log('net dashboard checks passed');
