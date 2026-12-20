// Checks for reading a whole session: repeated frames, edit points, the bowling-arm signature and
// slow motion, each from a failure seen on real net footage.
// Run: node --experimental-strip-types scripts/nets-session.test.ts
import assert from 'node:assert/strict';
import { armCycles, slowMotion } from '../src/nets/core/action.ts';
import { analyseSession } from '../src/nets/core/analyse.ts';
import { Kin } from '../src/nets/core/kin.ts';
import { cameraCuts, repeats, segments, slowFrom, type Seen } from '../src/nets/core/session.ts';

// Repeated frames: 25 fps padded to 30 repeats every sixth frame; a still camera on a waiting batter does not.
{
  const padded = Array.from({ length: 60 }, (_, i) => (i % 6 === 5 ? 0.04 : 0.8 + 0.2 * Math.sin(i)));
  assert.equal(repeats(padded).filter(Boolean).length, 10, 'padded frames are found');
  const still = Array.from({ length: 60 }, (_, i) => 0.12 + 0.06 * Math.sin(i * 1.7));
  assert.equal(repeats(still).filter(Boolean).length, 0, 'quiet but genuine frames are kept');
  assert.deepEqual(cameraCuts([0, 1, 1, 60, 1, 1]), [3], 'a camera cut is found');
}

/** Front arm up, pulled down, bowling arm over: wrist heights above the nose. `s` stretches time. */
function action(s: number, fps: number, hold = false) {
  const bump = (t: number, c: number, w: number, h: number, base: number) => base + (h - base) * Math.exp(-(((t - c) / w) ** 2));
  const t = Array.from({ length: Math.round(2.4 * s * fps) }, (_, i) => i / fps);
  const front = t.map((x) => bump(x, 1.0 * s, 0.11 * s, 0.22, -0.38)), bowl = t.map((x) => bump(x, 1.3 * s, (hold ? 0.5 : 0.085) * s, 0.28, -0.4));
  return { t, front, bowl, at: 1.3 * s };
}
for (const [s, fps] of [[1, 60], [2, 60], [4, 30], [4, 60]]) {
  const a = action(s, fps);
  for (const [l, r] of [[a.front, a.bowl], [a.bowl, a.front]]) {
    const d = armCycles(l, r, a.t, s > 1);
    assert.equal(d.length, 1, `one delivery at ${s}× slow, ${fps} fps`);
    assert.ok(Math.abs(a.t[d[0].i] - a.at) <= 0.03 * s + 1 / fps, `release at the top of the bowling arm (${s}×)`);
    assert.equal(slowMotion(d), s, `slow-motion factor ${s}×`);
  }
}
{
  const a = action(1, 60, true);
  assert.equal(armCycles(a.front, a.bowl, a.t).length, 0, 'an arm held up (appeal, signal) is not a delivery');
  const n = a.t.map(() => -0.3);
  assert.equal(armCycles(n, n, a.t).length, 0, 'hands down is not a delivery');
}

/** A batter in pixels: feet planted, hands together, one swing per ball. `jump` shifts the body (an edit). */
function batter(hx: number, hy: number, dx: number) {
  const img = new Float32Array(99), set = (j: number, x: number, y: number) => { img[j * 3] = x + dx; img[j * 3 + 1] = y; img[j * 3 + 2] = 0.95; };
  for (let j = 0; j < 33; j++) set(j, 600, 200);
  set(0, 600, 190); set(11, 580, 240); set(12, 625, 240); set(13, 590 + hx / 3, 290); set(14, 615 + hx / 3, 290);
  set(15, 600 + hx, 330 + hy); set(16, 606 + hx, 324 + hy); set(23, 588, 360); set(24, 614, 360);
  set(25, 580, 440); set(26, 620, 440); set(27, 575, 520); set(28, 628, 520); set(29, 572, 528); set(30, 632, 528); set(31, 590, 530); set(32, 645, 530);
  return { img, world: null as unknown as Float32Array, x: (601 + dx) / 1280, y: 300 / 720, size: 340 / 720, vis: 0.95 };
}
{
  // Three balls, 3 s each, with the wait between them edited out: the player jumps 30 px in one frame.
  const fps = 30, seen: Seen[] = [], hits: number[] = [];
  for (let ball = 0; ball < 3; ball++) {
    for (let i = 0; i < 90; i++) {
      const u = (i - 45) / 2, s = 1 / (1 + Math.exp(-u)); // hands sweep across the body around frame 45
      const first = ball > 0 && i === 0;
      seen.push({ t: seen.length / fps, c: [batter(-70 + 170 * s, -60 + 50 * Math.sin(Math.PI * s), ball % 2 ? 30 : 0)], cam: [0, 0], cut: first ? 2 : 0.2 + 0.05 * Math.sin(i) });
    }
    hits.push((ball * 90 + 45) / fps);
  }
  const { segs } = segments(seen, { w: 1280, h: 720, role: 'bat' });
  assert.equal(segs.length, 3, 'split at the two edit points');
  const out = analyseSession(segs.map((s) => s.track), { role: 'bat' })!;
  assert.equal(out.analysis.reps.length, 3, 'one shot per ball and none at the edits');
  out.analysis.reps.forEach((r, i) => {
    const sw = r.events.find((e) => e.key === 'swing')!;
    assert.equal(r.seg, i);
    assert.ok(Math.abs(sw.t - hits[i]) <= 0.1, `shot ${i + 1} at ${sw.t.toFixed(2)} s of video, want ${hits[i]}`);
  });
  assert.ok(Math.abs(slowFrom(seen, 120) - 4) < 0.01, '120 fps played at 30 is 4× slow');
  assert.equal(slowFrom(seen, 30), 1);
}
{
  // The accurate pose model has no 3D estimate and sends zeros: no angle may be read from them.
  const c = batter(0, 0, 0), frames = Array.from({ length: 40 }, (_, i) => ({ t: i / 30, img: c.img, world: new Float32Array(99) }));
  const k = new Kin({ frames, w: 1280, h: 720, fps: 30, dropped: 0 });
  assert.equal(k.has3d, false);
  assert.ok(k.WX.every((a) => a.every(Number.isNaN)) && k.WZ.every((a) => a.every(Number.isNaN)), 'empty 3D is missing, not zero');
}
console.log('net session checks passed');
