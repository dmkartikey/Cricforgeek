// Kohli retired from T20Is in 2024. Cricsheet is short of the official 4,188 runs, and the old chip
// still said "37 runs from 4,000 T20I runs" because he kept playing other formats.
// Run: node --experimental-strip-types scripts/milestones.test.ts
import assert from 'node:assert/strict';
import { activeInFormat, milestones } from '../src/lib/milestones.ts';

const kohli = {
  comps: [
    { comp: 'men-t20i', fam: 'T20', g: 'male', bat: { r: 3963 } },
    { comp: 'men-test', fam: 'TEST', g: 'male', bat: { r: 9230 } },
    { comp: 'ipl', fam: 'T20', g: 'male', bat: { r: 8000 } },
  ],
  seasons: { 'men-t20i': [['2024']], 'men-test': [['2026']], ipl: [['2026']] },
  recent: {
    bat: [
      ['2024-06-29', 'men-t20i', 'South Africa', 76],
      ['2026-05-01', 'ipl', 'Chennai', 40],
      ['2026-11-20', 'men-test', 'Australia', 80],
    ],
  },
  teams: [['India', 'male', '2008', '2026', 500]],
};

const now = new Date('2026-12-14T00:00:00Z');
const t20 = milestones(kohli, 'T20-male');
assert.equal(t20.length, 1);
assert.equal(t20[0].kind, 'runs');
assert.equal(t20[0].next, 4000);
assert.equal(t20[0].need, 37);
assert.equal(activeInFormat(kohli, 'T20-male', now), false, 'retired from T20Is in 2024');
assert.equal(activeInFormat(kohli, 'TEST-male', now), true, 'still playing Tests');

const active = {
  comps: [{ comp: 'men-t20i', fam: 'T20', g: 'male', bat: { r: 3800 } }],
  seasons: { 'men-t20i': [['2026']] },
  recent: { bat: [['2026-03-02', 'men-t20i', 'England', 50]] },
};
assert.equal(activeInFormat(active, 'T20-male', now), true);

// League games pushed the international out of the last-25 window; the season year still counts.
const windowed = {
  comps: [{ comp: 'men-odi', fam: 'ODI', g: 'male', bat: { r: 9600 } }],
  seasons: { 'men-odi': [['2025/26']] },
  recent: { bat: [['2024-01-01', 'ipl', 'Mumbai', 20]] },
};
assert.equal(activeInFormat(windowed, 'ODI-male', now), true);

const longGone = {
  comps: [{ comp: 'men-t20i', fam: 'T20', g: 'male', bowl: { w: 90 } }],
  seasons: { 'men-t20i': [['2024']] },
  recent: { bowl: [] },
};
assert.equal(activeInFormat(longGone, 'T20-male', now), false);

// A Test from January 2025 is still inside 24 months in December 2026. The same date in ODIs is not.
const jan2025 = {
  comps: [{ comp: 'men-test', fam: 'TEST', g: 'male', bat: { r: 2000 } }, { comp: 'men-odi', fam: 'ODI', g: 'male', bat: { r: 4000 } }],
  seasons: { 'men-test': [['2025']], 'men-odi': [['2025']] },
  recent: { bat: [['2025-01-10', 'men-test', 'England', 40], ['2025-01-10', 'men-odi', 'England', 40]] },
};
assert.equal(activeInFormat(jan2025, 'TEST-male', now), true, 'Tests stay active for about 24 months');
assert.equal(activeInFormat(jan2025, 'ODI-male', now), false, 'ODIs use about 12 months');

// Women's ODIs are sparse. Fourteen months since the last ODI still counts; the same gap does not for men.
const womenOdi = {
  comps: [{ comp: 'women-odi', fam: 'ODI', g: 'female', bat: { r: 4200 } }],
  seasons: { 'women-odi': [['2025']] },
  recent: { bat: [['2025-10-01', 'women-odi', 'South Africa', 60]] },
};
assert.equal(activeInFormat(womenOdi, 'ODI-female', now), true, 'women ODIs stay active for about 24 months');
const menOdiGap = {
  comps: [{ comp: 'men-odi', fam: 'ODI', g: 'male', bat: { r: 4200 } }],
  seasons: { 'men-odi': [['2025']] },
  recent: { bat: [['2025-10-01', 'men-odi', 'South Africa', 60]] },
};
assert.equal(activeInFormat(menOdiGap, 'ODI-male', now), false, 'men ODIs still use about 12 months');

// Women's Tests are occasional. Thirty months since the last one still counts; a men's Test that old does not.
const womenTest = {
  comps: [{ comp: 'women-test', fam: 'TEST', g: 'female', bat: { r: 800 } }],
  seasons: { 'women-test': [['2024']] },
  recent: { bat: [['2024-06-01', 'women-test', 'Australia', 40]] },
};
assert.equal(activeInFormat(womenTest, 'TEST-female', now), true, 'women Tests stay active for about four years');
const menTestGap = {
  comps: [{ comp: 'men-test', fam: 'TEST', g: 'male', bat: { r: 800 } }],
  seasons: { 'men-test': [['2024']] },
  recent: { bat: [['2024-06-01', 'men-test', 'Australia', 40]] },
};
assert.equal(activeInFormat(menTestGap, 'TEST-male', now), false, 'men Tests stay at about 24 months');

console.log('milestone checks passed');
