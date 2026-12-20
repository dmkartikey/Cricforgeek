// Turns measurements into plain-English findings with a drill for each. Thresholds come from published
// cricket biomechanics where there is a clear line (mixed action, front-knee groups) and from common
// coaching practice elsewhere; each finding names the measurements it rests on so the player can check.
import { median } from './signal.ts';
import type { Finding, Metric, Rep, Role } from './types.ts';

/** One value per metric key: the median across reps, with the confidence of the weakest rep. */
export function summarise(reps: Rep[]): Map<string, Metric> {
  const by = new Map<string, Metric[]>();
  for (const r of reps) for (const m of r.metrics) by.set(m.key, [...(by.get(m.key) ?? []), m]);
  const out = new Map<string, Metric>();
  const order = { low: 0, medium: 1, high: 2 } as const;
  for (const [key, ms] of by) {
    const v = median(ms.map((m) => m.value));
    const near = ms.reduce((a, b) => (Math.abs(b.value - v) < Math.abs(a.value - v) ? b : a));
    const weakest = ms.reduce((a, b) => (order[b.conf] < order[a.conf] ? b : a));
    out.set(key, { ...near, value: v, conf: weakest.conf, confWhy: weakest.confWhy ?? near.confWhy });
  }
  return out;
}

export function coach(role: Role, reps: Rep[]): Finding[] {
  const s = summarise(reps);
  const f: Finding[] = [];
  const g = (k: string) => s.get(k);
  const push = (x: Finding) => f.push(x);
  const sure = (m?: Metric) => !!m && m.conf !== 'low';

  if (role === 'bowl') {
    const scr = g('scr'), sep = g('sep');
    if ((scr && scr.value >= 30) || (sep && sep.value >= 30)) {
      const which = scr && scr.value >= 30 ? `shoulders turn back ${Math.round(scr.value)}° after back-foot landing` : `hips and shoulders are ${Math.round(sep!.value)}° apart at back-foot landing`;
      push({ id: 'mixed', level: sure(scr) || sure(sep) ? 'safety' : 'watch', title: 'Signs of a mixed action',
        detail: `Your ${which}. Research on young fast bowlers links a mixed action (about 30° or more) with stress fractures in the lower back. A single phone camera cannot settle this, so have a qualified coach look at it before you change anything, and keep an eye on workload.`,
        basis: ['scr', 'sep'], at: (scr ?? sep)!.at,
        drill: 'With a coach: walk-through and three-step deliveries that keep the hips and shoulders lined up at back-foot landing, filmed from directly behind.' });
    } else if (scr && sep && scr.conf !== 'low') {
      push({ id: 'aligned', level: 'good', title: 'Hips and shoulders work together', detail: `Shoulder counter-rotation of ${Math.round(scr.value)}° and a ${Math.round(sep.value)}° hip–shoulder gap are inside the range linked with fewer back injuries.`, basis: ['scr', 'sep'], at: scr.at });
    }
    const bend = g('sideBend');
    if (bend && bend.value > 40) push({ id: 'sidebend', level: 'watch', title: 'Big side bend at release', detail: `Your trunk leans ${Math.round(bend.value)}° sideways at release. That gives a high arm but loads the lower back on one side; worth managing with core strength and sensible bowling loads.`, basis: ['sideBend'], at: bend.at,
      drill: 'Side planks and anti-rotation work (Pallof press) twice a week; bowl to a target with a taller, more upright finish.' });
    const knee = g('kneeFlex'), kbr = g('kneeBR');
    if (knee && kbr) {
      const drill = 'Front-leg brace drills: walk-through onto a firm front leg, then medicine-ball throws over a braced front leg. Strength work: split squats and drop landings.';
      if (kbr.value < 150) push({ id: 'knee', level: 'fix', title: 'Front leg gives way', detail: `Your front knee bends ${Math.round(knee.value)}° after landing and is at ${Math.round(kbr.value)}° at release. A collapsing front leg soaks up the energy from your run-up instead of passing it into the ball.`, basis: ['kneeFlex', 'kneeBR'], at: knee.at, drill });
      else if (kbr.value < 165 && knee.value >= 10) push({ id: 'knee', level: 'watch', title: 'Front knee softens', detail: `Your front knee gives ${Math.round(knee.value)}° after landing and is at ${Math.round(kbr.value)}° at release. A firmer front leg would turn more of your run-up into pace.`, basis: ['kneeFlex', 'kneeBR'], at: knee.at, drill });
      else if (kbr.value >= 165) push({ id: 'knee', level: 'good', title: 'Firm front leg', detail: `Your front knee is at ${Math.round(kbr.value)}° at release. A firm front leg at release is the pattern seen in the fastest bowlers.`, basis: ['kneeFlex', 'kneeBR'], at: kbr.at });
    }
    const tf = g('trunkFlex');
    if (tf) {
      if (tf.value < 15) push({ id: 'trunk', level: 'watch', title: 'Little drive over the front leg', detail: `Your upper body tips forward ${Math.round(tf.value)}° from landing to release. Getting more of the chest over the front leg adds pace.`, basis: ['trunkFlex'], at: tf.at,
        drill: 'Bowl from a short run-up and finish with your chest over your front thigh; hold the finish for two seconds.' });
      else if (tf.value >= 25) push({ id: 'trunk', level: 'good', title: 'Strong trunk drive', detail: `Your chest drives ${Math.round(tf.value)}° forward over the front leg between landing and release, which helps you bowl quicker.`, basis: ['trunkFlex'], at: tf.at });
    }
    const st = g('stride');
    if (st && st.conf !== 'low') {
      if (st.value < 0.65) push({ id: 'stride', level: 'watch', title: 'Short delivery stride', detail: `Your stride is ${Math.round(st.value * 100)}% of your height. A slightly longer stride can add pace without losing control.`, basis: ['stride'], at: st.at,
        drill: 'Mark your current front-foot spot and a second one 15 cm further on; land on the new mark from a short run.' });
      else if (st.value > 0.95) push({ id: 'stride', level: 'watch', title: 'Very long delivery stride', detail: `Your stride is ${Math.round(st.value * 100)}% of your height. Overstriding makes it hard to brace the front leg and can strain the groin and back.`, basis: ['stride'], at: st.at,
        drill: 'Land on a mark 15 cm shorter while keeping the same run-up speed.' });
    }
    const rh = g('releaseH');
    if (rh && rh.value < 1.0) push({ id: 'release', level: 'watch', title: 'Low release point', detail: `The ball leaves your hand at ${Math.round(rh.value * 100)}% of your height. A higher release gives more bounce.`, basis: ['releaseH'], at: rh.at,
      drill: 'Bowl at a high target (a cone on a stump) from a few paces, keeping the bowling arm brushing close to the ear.' });
    const ff = g('footLine');
    if (ff) {
      if (ff.value > 0.15) push({ id: 'footline', level: 'watch', title: 'Front foot lands well across', detail: 'Landing far across your body blocks the hips from turning through and can push the ball down the leg side.', basis: ['footLine'], at: ff.at,
        drill: 'Lay a line on the crease from your back-foot mark to the batter; land the front foot on or just across it.' });
      else if (ff.value < -0.12) push({ id: 'footline', level: 'watch', title: 'Front foot lands open', detail: 'Landing wide of your back-foot line opens the body early and makes you fall away.', basis: ['footLine'], at: ff.at,
        drill: 'Bowl along a line on the ground and finish with your momentum running straight down it.' });
    }
    const hf = g('headFall');
    if (hf && hf.value > 0.12) push({ id: 'headfall', level: 'fix', title: 'Head falls away at release', detail: 'Your head is outside your front foot at release. Keeping it over the front foot gives a steadier line.', basis: ['headFall'], at: hf.at,
      drill: 'Bowl with a target in line with your front foot; keep your eyes level and on the target through release.' });
    const fa = g('frontArm');
    if (fa && fa.value < -0.05) push({ id: 'frontarm', level: 'watch', title: 'Low front arm at landing', detail: 'Your front arm is below shoulder height at front-foot landing. A high front arm pulled down hard helps the body rotate.', basis: ['frontArm'], at: fa.at,
      drill: 'Stand-and-deliver drill: front arm high, pointing at the target, then pull it down into your side as you release.' });
  } else {
    const hk = g('headKnee');
    if (hk) {
      if (hk.value < -0.05) push({ id: 'head', level: 'fix', title: 'Head behind the front knee', detail: 'Near contact your head is behind your front knee, so your weight is going back. Leading with the head gets you over the ball.', basis: ['headKnee'], at: hk.at,
        drill: 'Throw-downs with a cone a stride in front: lead with your head towards it before the bat comes down. Then front-foot drives off a tee with the head over the knee.' });
      else if (hk.value >= -0.03 && hk.value <= 0.1) push({ id: 'head', level: 'good', title: 'Head over the ball', detail: 'Your head is over or just ahead of your front knee near contact.', basis: ['headKnee'], at: hk.at });
    }
    const hfl = g('headFlow');
    if (hfl && hfl.value < -0.03) push({ id: 'fallback', level: 'fix', title: 'Head falls back in the downswing', detail: 'Your head moves away from the bowler as the bat comes down. That pulls the bat across the line and lifts the ball.', basis: ['headFlow'], at: hfl.at,
      drill: 'Tennis-ball drops: a partner drops balls in front of the front pad; drive them along the ground while keeping your head going towards the ball.' });
    const fk = g('frontKnee');
    if (fk && fk.value > 172) push({ id: 'knee', level: 'watch', title: 'Locked front leg', detail: `Your front leg is almost straight (${Math.round(fk.value)}°) at the swing. A bent front knee takes your weight into the shot.`, basis: ['frontKnee'], at: fk.at,
      drill: 'Front-foot drives off a tee from a split stance: bend the front knee until your head is over it, then swing.' });
    const ss = g('setSync');
    if (ss) {
      if (ss.value < -150) push({ id: 'set', level: 'watch', title: 'Backlift peaks early', detail: `Your hands reach the top ${Math.round(-ss.value)} ms before the stride foot lands. The bat can start down before your weight arrives.`, basis: ['setSync'], at: ss.at,
        drill: 'Shadow batting to a count: "and" lift, "land" foot down with the hands still up, "hit". Then the same with throw-downs.' });
      else if (ss.value > 150) push({ id: 'set', level: 'watch', title: 'Late backlift', detail: `Your hands reach the top ${Math.round(ss.value)} ms after the stride foot lands, which leaves less time for the downswing against pace.`, basis: ['setSync'], at: ss.at,
        drill: 'Start the backlift with the trigger movement; practise against a bowling machine at rising speed.' });
      else push({ id: 'set', level: 'good', title: 'Set in time', detail: 'Your hands are at the top of the backlift as your stride foot lands.', basis: ['setSync'], at: ss.at });
    }
    const b = g('base');
    if (b && b.conf !== 'low' && (b.value < 0.14 || b.value > 0.34)) push({ id: 'base', level: 'watch', title: b.value < 0.14 ? 'Narrow stance' : 'Wide stance', detail: b.value < 0.14 ? 'Feet close together make it harder to stay balanced as you move.' : 'A very wide stance makes it harder to get forward to full balls.', basis: ['base'], at: b.at,
      drill: 'Set your feet about shoulder width apart, weight on the balls of the feet; check it on video before each net.' });
    const sk = g('stanceKnee');
    if (sk && sk.value > 175) push({ id: 'stance', level: 'watch', title: 'Straight legs in the stance', detail: 'A slight knee flex keeps you ready to move forward or back.', basis: ['stanceKnee'], at: sk.at, drill: 'Soft knees, weight on the balls of the feet: practise the stance in front of a mirror.' });
    const eyes = g('eyesStance') ?? g('eyesSwing');
    if (eyes && eyes.value > 15) push({ id: 'eyes', level: 'watch', title: 'Head tilted', detail: `Your eye line is ${Math.round(eyes.value)}° off level. Level eyes judge line and length best.`, basis: ['eyesStance', 'eyesSwing'], at: eyes.at,
      drill: 'Stance in front of a mirror with a horizontal line taped on it; keep both eyes level with the line.' });
    const hfo = g('headFoot');
    if (hfo && hfo.value > 0.1) push({ id: 'line', level: 'fix', title: 'Head outside the line of the front foot', detail: 'Seen down the pitch, your head is well to the side of your front foot near contact, but this view cannot confirm the line of the ball. Compare similar feeds.', basis: ['headFoot'], at: hfo.at,
      drill: 'Throw-downs on a line of tape: step onto the tape with the head over the front foot and play straight.' });
    const lean = g('sideLean');
    if (lean && lean.value > 25) push({ id: 'lean', level: 'watch', title: 'Falling over', detail: `Your trunk leans ${Math.round(lean.value)}° sideways at the swing.`, basis: ['sideLean'], at: lean.at, drill: 'Hold your finish for three seconds after every throw-down.' });
    const fin = g('finish');
    if (fin && !fin.text.startsWith('Balanced')) push({ id: 'finish', level: 'watch', title: 'Off balance at the finish', detail: 'Your head is not over your feet just after the swing. A balanced finish shows the weight was under control.', basis: ['finish'], at: fin.at,
      drill: 'Hold the finish for three seconds after each drive; if you cannot, shorten the stride a little.' });
  }
  const rank = { safety: 0, fix: 1, watch: 2, good: 3 } as const;
  // No advice from a rough number. A possible mixed action still shows, worded as something to check.
  return f.filter((x) => x.id === 'mixed' || sure(x.basis.map(g).find(Boolean)))
    .sort((a, b) => rank[a.level] - rank[b.level]);
}
