// Checks for the annotated video: which notes are made, when the video stops for them, where the labels go
// and how a saved file is timed. Drawing and encoding need a browser and are checked there.
// Run: node --experimental-strip-types scripts/nets-annotate.test.ts
import assert from 'node:assert/strict';
import { Kin } from '../src/nets/core/kin.ts';
import { LM, type Analysis, type Confidence, type Metric, type Rep } from '../src/nets/core/types.ts';
import { arc, bodyPoints, edge, place, wrap } from '../src/nets/annotate/layout.ts';
import { clipsFor, holdFor, jointsOf, marksFor, MAX_AT_ONCE, notesFor, rateFor, stopsFor, type Note } from '../src/nets/annotate/notes.ts';
import { clipLength, fitSize, timeline } from '../src/nets/annotate/timeline.ts';

/** A player standing still in the middle of a 1280 × 720 picture. `hide` lists joints the model never saw. */
function stand(n: number, fps: number, hide: number[] = []) {
  const img = new Float32Array(99), set = (j: number, x: number, y: number) => { img[j * 3] = x; img[j * 3 + 1] = y; img[j * 3 + 2] = hide.includes(j) ? 0 : 0.95; };
  for (let j = 0; j < 33; j++) set(j, 640, 200);
  for (const [l, r, dx, y] of [[LM.lSh, LM.rSh, 25, 240], [LM.lEl, LM.rEl, 40, 300], [LM.lWr, LM.rWr, 45, 350], [LM.lHip, LM.rHip, 15, 360], [LM.lKnee, LM.rKnee, 22, 450], [LM.lAnk, LM.rAnk, 30, 540], [LM.lToe, LM.rToe, 45, 550]]) { set(l, 640 - dx, y); set(r, 640 + dx, y); }
  return new Kin({ frames: Array.from({ length: n }, (_, i) => ({ t: i / fps, img: Float32Array.from(img), world: null })), w: 1280, h: 720, fps, dropped: 0 });
}
const metric = (key: string, value: number, at: number | undefined, conf: Confidence = 'high', confWhy?: string): Metric => ({ key, label: key, value, text: `${value}`, conf, confWhy, at, help: `About ${key}.` });
const rep = (n: number, t: number, metrics: Metric[], seg = 0): Rep => ({ n, seg, metrics, events: [{ key: 'ffc', label: 'Front foot lands', t, i: 0 }, { key: 'br', label: 'Release', t: t + 0.2, i: 0 }] });
const session = (reps: Rep[], role: 'bowl' | 'bat' = 'bowl'): Analysis => ({ role, view: 'side', viewAuto: true, hand: 'R', handAuto: true, reps, consistency: [], findings: [], quality: { fps: 50, found: 1, vis: 1, size: 0.5, issues: [], grade: 'high' } });
const part = (k = stand(500, 50), t0 = 0, scale = 1) => ({ k, t0, scale });

// Notes come from what was measured, on the frame it was measured.
{
  const r = rep(1, 2, [metric('kneeFlex', 30, 2.1), metric('kneeBR', 140, 2.2, 'low', 'Knee hidden.'), metric('releaseH', 1.2, 2.2), metric('runup', 3, 1.9), metric('frontArm', NaN, 2), metric('stride', 0.8, undefined)]);
  const ns = notesFor(r, session([r]), part(), 'L'), by = (id: string) => ns.find((n) => n.id === `1-${id}`);
  const knee = by('knee')!;
  assert.equal(knee.level, 'fix'); assert.equal(knee.title, 'Front leg gives way');
  assert.equal(knee.t, 2.1); assert.equal(knee.i, 105, 'on the exact frame');
  assert.equal(knee.value, '30'); assert.ok(knee.rough, 'one unsure measurement makes the finding rough'); assert.equal(knee.why, 'Knee hidden.');
  assert.deepEqual(knee.marks, [{ kind: 'angle', a: LM.lHip, b: LM.lKnee, c: LM.lAnk }], 'points at the front knee');
  assert.ok(!by('m-kneeBR') && !by('m-kneeFlex'), 'a measurement is not repeated once a finding has used it');
  assert.equal(by('m-releaseH')!.level, 'info'); assert.ok(!by('m-releaseH')!.rough);
  assert.ok(!by('m-runup'), 'nothing on the body to point at');
  assert.ok(!by('m-frontArm') && !by('m-stride'), 'no value or no frame means no note');
}
// Each ball is judged on its own numbers, not the session's.
{
  const bad = rep(1, 2, [metric('kneeFlex', 30, 2.1), metric('kneeBR', 140, 2.2)]), good = rep(2, 6, [metric('kneeFlex', 2, 6.1), metric('kneeBR', 175, 6.2)]);
  const a = session([bad, good]);
  assert.equal(notesFor(bad, a, part(), 'L').find((n) => n.id === '1-knee')!.level, 'fix');
  assert.equal(notesFor(good, a, part(), 'L').find((n) => n.id === '2-knee')!.level, 'good');
}
// A joint that was never seen is not pointed at.
{
  const r = rep(1, 2, [metric('kneeFlex', 30, 2.1), metric('kneeBR', 140, 2.2), metric('releaseH', 1.2, 2.2)]);
  const ns = notesFor(r, session([r]), part(stand(500, 50, [LM.lAnk])), 'L');
  assert.deepEqual(ns.map((n) => [n.id, n.marks.length]), [['1-knee', 0]], 'the finding stays without a mark; the plain measurement goes');
}
// Video seconds and frame numbers agree for a later stretch filmed 4× slow.
{
  const r = rep(1, 11, [metric('releaseH', 1.2, 14)], 1), p = part(stand(300, 200), 10, 0.25);
  const ns = notesFor(r, session([r]), p, 'L');
  assert.equal(ns[0].i, 200, '4 s of video is 1 s of play'); assert.equal(ns[0].seg, 1);
  assert.equal(rateFor(0.25, p), 1, 'footage already 4× slow plays untouched at quarter speed'); assert.equal(rateFor(0.25, part()), 0.25);
}
// Every mark uses real joints on both sides.
for (const role of ['bowl', 'bat'] as const) for (const front of ['L', 'R'] as const) for (const key of ['kneeFFC', 'trunkFlex', 'stride', 'releaseH', 'armAngle', 'sep', 'headFall', 'stanceKnee', 'eyesSwing', 'headKnee', 'finish'])
  for (const m of marksFor(key, { role, hand: front === 'L' ? 'R' : 'L' }, front)) for (const j of jointsOf(m)) assert.ok(j >= 0 && j < 33, `${role} ${key}`);

// At most a couple at once, and no finding lost.
{
  const mk = (id: string, i: number, level: Note['level']): Note => ({ id, i, level, t: i / 50, seg: 0, rep: 1, title: id, value: '', detail: 'word '.repeat(60), rough: false, marks: [] });
  const all = [mk('a', 100, 'fix'), mk('b', 100, 'watch'), mk('c', 100, 'good'), mk('d', 100, 'info'), mk('e', 100, 'info'), mk('f', 50, 'info')];
  const stops = stopsFor(all);
  assert.ok(stops.every((s) => s.notes.length <= MAX_AT_ONCE));
  assert.deepEqual(stops.map((s) => s.notes.map((n) => n.id).join('')), ['f', 'ab', 'cd'], 'in time order; a measurement only fills a free place');
  assert.deepEqual(stopsFor(all, false).map((s) => s.notes.map((n) => n.id).join('')), ['ab', 'c']);
  assert.ok(holdFor(all.slice(0, 2)) === 9 && holdFor([{ ...all[0], detail: '' }]) === 2.5, 'reading time is bounded');
}
// Clips cover their notes, stay inside the footage and do not overlap.
{
  const rs = [rep(1, 0.1, [metric('releaseH', 1.2, 0.3)]), rep(2, 1, [metric('releaseH', 1.2, 1.2)]), rep(3, 9.7, [metric('releaseH', 1.2, 9.9)])];
  const cs = clipsFor(session(rs), [part()], 'L');
  assert.equal(cs[0].from, 0); assert.ok(cs[2].to <= 9.98 + 1e-9);
  cs.forEach((c, i) => {
    assert.ok(c.stops.length === 1 && c.stops.every((s) => s.t >= c.from && s.t <= c.to), `clip ${c.rep} holds its note`);
    if (i) assert.ok(c.from >= cs[i - 1].to, 'no overlap');
  });
  assert.equal(clipsFor(session(rs), [part()], 'L', { measurements: false }).flatMap((c) => c.stops).length, 0);
  assert.equal(clipsFor(session([]), [part()], 'L').length, 0);
}

// Labels: inside the picture, off the player and off each other.
{
  const area = { x: 6, y: 6, w: 331, h: 600 }, p = (x: number, y: number) => ({ x, y });
  const body = bodyPoints([[p(170, 150), p(170, 350)], [p(170, 350), p(150, 560)], [p(170, 350), p(195, 560)], [p(130, 200), p(210, 200)]], 10);
  const bs = place(area, [{ w: 110, h: 60, to: p(150, 450) }, { w: 110, h: 60, to: p(150, 440) }], body, { ...p(170, 150), r: 12 }, 6);
  for (const b of bs) {
    assert.ok(b.x >= area.x && b.y >= area.y && b.x + b.w <= area.x + area.w + 1e-9 && b.y + b.h <= area.y + area.h + 1e-9);
    assert.ok(!body.some((q) => q.x > b.x && q.x < b.x + b.w && q.y > b.y && q.y < b.y + b.h), 'clear of the player');
  }
  const [a, b] = bs;
  assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, 'clear of each other');
  // A player who fills the picture: still placed inside it, and not on the face.
  const big = bodyPoints([[p(170, 20), p(170, 600)], [p(10, 200), p(330, 200)], [p(10, 400), p(330, 400)]], 10);
  const [c] = place(area, [{ w: 150, h: 60, to: p(170, 400) }], big, { ...p(170, 60), r: 12 }, 6);
  assert.ok(c.y > 72 || c.x > 182 || c.x + c.w < 158);
  assert.deepEqual(edge({ x: 0, y: 0, w: 10, h: 10 }, p(30, 5)), p(10, 5));
  assert.deepEqual(wrap('Front leg gives way', 9, (s) => s.length), ['Front leg', 'gives way']);
  assert.deepEqual(wrap('Counterrotation now', 5, (s) => s.length), ['Counterrotation', 'now']);
  const g = arc(p(0, 0), p(-10, 1), p(-10, -1)); // across the ±180° join
  assert.equal(g.ccw, false, 'the short way round');
}

// Saved timing: slowed down, frozen on the note, with no gaps.
{
  const stop = { t: 1.0, seg: 0, i: 50, rep: 1, notes: [], hold: 3 };
  const run = (fps: number, rate: number) => {
    const time = timeline(60), stops = [stop], out = [];
    for (let i = 0; i < 2 * fps; i++) for (const f of time.frame(i / fps, 1 / fps, rate, stops)) out.push({ ...f, src: i });
    assert.equal(stops.length, 0);
    return { out, length: time.length };
  };
  const { out, length } = run(50, 0.25);
  assert.ok(Math.abs(length - 11) < 1e-6, '2 s at quarter speed plus a 3 s pause');
  assert.ok(Math.abs(length - clipLength({ from: 0, to: 2, stops: [stop] }, 0.25)) < 1e-6);
  const held = out.filter((f) => f.stop);
  assert.ok(Math.abs(held.reduce((n, f) => n + f.dur, 0) - 3) < 1e-6);
  assert.ok(held.every((f) => f.src === 50), 'frozen on the frame that is on screen at 1.00 s');
  for (const r of [out, run(240, 1).out]) for (let i = 1; i < r.length; i++) assert.ok(Math.abs(r[i].at - r[i - 1].at - r[i - 1].dur) < 1e-6 && r[i].dur > 0, 'no gaps');
  const fast = run(240, 1).out.filter((f) => !f.stop);
  assert.ok(fast.length <= 2 * 60 + 2 && fast.length >= 2 * 60 - 2, '240 frames a second is thinned to 60');
}
assert.deepEqual(fitSize(1080, 1920), { w: 1080, h: 1920 }); assert.deepEqual(fitSize(3840, 2160), { w: 1920, h: 1080 }); assert.deepEqual(fitSize(853, 479), { w: 854, h: 480 });
console.log('net annotation checks passed');
