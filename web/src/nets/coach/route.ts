// Decides who answers a typed question. Facts come from the sheet, word for word; the language model only
// explains them. Tested on real sessions, a small model left to find its own facts praised faults, called
// things it had not seen "good", and shrugged at back pain. So anything with a right answer is answered here,
// and for the rest the model gets a checked answer to put in its own words, which also stands in if it strays.
import type { Analysis } from '../core/types.ts';
import { rowsOf, standouts } from '../dashboard/stats.ts';
import { SURE, type Fact, type Facts } from './facts.ts';
import { quickAnswer } from './quick.ts';

export type Route =
  /** A complete answer from the sheet. */
  | { by: 'sheet'; text: string }
  /** The model explains `draft`, knowing only `brief`. `faulty` are words it must not praise. */
  | { by: 'model'; draft: string; brief: string; faulty: RegExp | null };

type Topic = { name: string; ask: RegExp; keys: string[]; faults: string[] };
/** What players call things, the measurements behind each, and the findings about it. */
const TOPICS: Record<Analysis['role'], Topic[]> = {
  bat: [
    { name: 'head position', ask: /\bheads?\b|fall(ing)? (over|across|away)/i, keys: ['headFoot', 'headKnee', 'headFlow', 'sideLean'], faults: ['line', 'head', 'fallback', 'lean'] },
    { name: 'balance', ask: /balanc|topple|stumbl|\blean/i, keys: ['finish', 'sideLean'], faults: ['finish', 'lean'] },
    { name: 'eye line', ask: /\beyes?\b|\btilt/i, keys: ['eyesStance', 'eyesSwing'], faults: ['eyes'] },
    { name: 'backlift', ask: /back ?lift|pick ?-?up|hands? (go|come|up)/i, keys: ['backlift', 'setSync'], faults: ['set'] },
    { name: 'front knee', ask: /\bknees?\b|front leg/i, keys: ['frontKnee', 'stanceKnee'], faults: ['knee', 'stance'] },
    { name: 'stance', ask: /\bstance\b|\bset ?up\b/i, keys: ['base', 'stanceKnee', 'openStance', 'eyesStance'], faults: ['base', 'stance'] },
    { name: 'timing', ask: /\btiming\b|\btrigger\b|\blate\b|\bearly\b|\brush/i, keys: ['trigToSwing', 'setSync'], faults: ['set'] },
    { name: 'hand speed', ask: /hand ?speed/i, keys: ['handSpeed'], faults: [] },
    { name: 'stride', ask: /\bstrides?\b|foot ?work|\bfeet\b/i, keys: ['base'], faults: ['base'] },
  ],
  bowl: [
    { name: 'head position', ask: /\bheads?\b|fall(ing)? (over|away)/i, keys: ['headFall', 'sideBend'], faults: ['headfall', 'sidebend'] },
    { name: 'front knee', ask: /\bknees?\b|front leg|\bbrac/i, keys: ['kneeBR', 'kneeFlex', 'kneeFFC'], faults: ['knee'] },
    { name: 'stride', ask: /\bstrides?\b/i, keys: ['stride'], faults: ['stride'] },
    { name: 'front foot', ask: /front foot|\bfeet\b|\bfoot\b|no.?ball/i, keys: ['footLine'], faults: ['footline'] },
    { name: 'front arm', ask: /front arm|(non.?bowling|leading) arm/i, keys: ['frontArm'], faults: ['frontarm'] },
    { name: 'release', ask: /\breleas|\barm (angle|slot|height)|\bbounce\b|\bheight\b/i, keys: ['releaseH', 'armAngle'], faults: ['release'] },
    { name: 'action type', ask: /mixed|\baction\b|side.?on|front.?on|shoulders?|\bhips?\b|counter/i, keys: ['scr', 'sep', 'shBFC', 'hipBFC'], faults: ['mixed', 'aligned'] },
    { name: 'body drive', ask: /trunk|\bchest\b|\bdrive\b|follow.?through/i, keys: ['trunkFlex'], faults: ['trunk'] },
    { name: 'run-up', ask: /run.?up/i, keys: ['runup'], faults: [] },
    { name: 'side bend', ask: /side ?bend|\blean/i, keys: ['sideBend'], faults: ['sidebend'] },
  ],
};

const PAIN = /\b(pain|hurts?|hurting|ache|aches|aching|sore|injur\w*|strain(ed)?|sprain\w*|stress fracture|swollen|swelling|numb\w*|tingl\w*|physio|stiff(ness)?)\b/i;
const OTHERS = /\b(kohli|sachin|tendulkar|dhoni|rohit|bumrah|root|smith|babar|gill|starc|cummins|anderson|warne|pros?|professionals?|international|other (players|people|batters|bowlers)|average (player|batter|bowler)|for my age|good enough)\b/i;
const GAUGE = /\b(km\/?h|kph|kmph|mph|miles per hour|how (fast|quick)|bat ?speed|ball ?speed|pace|quick am i)\b/i;
const BALL = /\b(line and length|line & length|good length|yorkers?|swing(ing)? the ball|seam|spin (rate|revs)|revs|edge[ds]?|lbw|was i out|middle[ds]? it|contact point|where (did|was) the ball|hit the ball|pitch map)\b/i;
const BEST = /\b(best|worst|favou?rite|cleanest|poorest|weakest)\b.*\b(balls?|delivery|deliveries|shots?|one)\b|\b(balls?|delivery|deliveries|shots?|one)\b.*\b(best|worst|cleanest|poorest|weakest)\b|\bwhich (ball|delivery|shot)\b/i;
const PLAN = /\b(plan|schedule|routine|practi[cs]e|session|nets?|warm.?up|train(ing)?)\b/i;
const DRILL = /\b(drills?|exercises?)\b/i;
const BETTER = /\b(improv\w*|progress|getting better|better than (last|before)|last (time|session|week))\b/i;
const DOES = /\b(how (do|can|should|to)|why|stop|fix|correct|help|explain|matter|mean|important|wrong|reason|work on)\b/i;

const one = (x: Fact) => `${x.label}: ${x.text} (${SURE[x.conf]}). ${x.plain}${x.verdict ? ` ${x.verdict}.` : ''}`;

function bestOf(f: Facts, a: Analysis): string {
  const { best, odd } = standouts(rowsOf(a), a.reps);
  const One = f.one[0].toUpperCase() + f.one.slice(1), out: string[] = [];
  if (best) out.push(`${One} ${best.n} was closest to what coaches look for: ${best.hit} of its ${best.of} clear readings were inside the target range.`);
  else out.push(f.reps < 3 ? `It takes at least three ${f.many} to pick one out, and this session has ${f.reps}.` : `No ${f.one} stood out as best: the clear readings came out about the same each time.`);
  if (odd) out.push(`${One} ${odd.n} was the least like the others${odd.reasons.length ? `: ${odd.reasons.map((r) => `${r.label.toLowerCase()} was ${r.text}, when ${r.usual} is usual for you`).join('; ')}` : ''}.`);
  out.push('This is about your movement only. The video does not show the analyser where the ball went.');
  return out.join(' ');
}

export function route(f: Facts, a: Analysis, question: string): Route {
  const q = question.trim(), sheet = (text: string): Route => ({ by: 'sheet', text });
  if (PAIN.test(q)) {
    const load = f.faults.find((x) => x.level === 'safety' || x.id === 'sidebend');
    return sheet(`Please stop if it hurts, and see a doctor or physio before your next session, especially if it is your back, it lasts more than a few days, or you are still growing. I can only see how you move on video, so I cannot tell you what is causing pain.${load ? ` Show them this from your report: "${load.title}".` : ''}`);
  }
  if (!f.reps) return sheet(`No ${f.one} was found in this clip, so there is nothing to go on yet. Film it again with your whole body in the picture.`);
  if (BETTER.test(q)) return sheet(quickAnswer(f, q, 'last')!);
  if (OTHERS.test(q)) return sheet('I only compare you with yourself, not with other players: camera angle and distance change the numbers too much for a fair match. Save this session, film the next one from the same spot, and "My progress" will show what has changed.');
  if (BEST.test(q)) return sheet(bestOf(f, a));
  const topics = TOPICS[f.role].filter((t) => t.ask.test(q));
  const runs = topics.some((t) => t.name === 'run-up');
  if (GAUGE.test(q) && !DOES.test(q.replace(/how (fast|quick)/i, '')) && !runs) {
    const hand = f.facts.find((x) => x.key === 'handSpeed');
    return sheet(f.role === 'bat' ? `Bat speed is not measured: the analyser follows your body, not the bat.${hand ? ` The nearest thing it has is your hands. ${one(hand)}` : ''}` : 'Ball speed is not measured: the analyser follows your body, not the ball. A speed gun or a radar app would tell you that.');
  }
  if (BALL.test(q) && !topics.length) return sheet('That is about the ball, and the analyser only follows your body, so I cannot tell from this video.');

  const faults = f.faults.filter((x) => !x.rough), hitFault = faults.find((x) => topics.some((t) => t.faults.includes(x.id)));
  if (DRILL.test(q)) {
    const x = hitFault ?? (topics.length ? undefined : faults[0]);
    return sheet(x?.drill ? `For "${x.title}": ${x.drill}` : topics.length ? `Nothing was clearly wrong with your ${topics[0].name}, so there is no drill for it in this session.${faults[0]?.drill ? ` The one worth your time is "${faults[0].title}": ${faults[0].drill}` : ''}` : 'There is no fault here that needs a drill. Keep your normal practice going.');
  }
  if (!topics.length && PLAN.test(q)) return sheet(quickAnswer(f, q, 'plan')!);

  if (topics.length) {
    const keys = new Set(topics.flatMap((t) => t.keys)), seen = f.facts.filter((x) => keys.has(x.key)), name = topics[0].name;
    const good = f.strengths.find((x) => !x.rough && topics.some((t) => t.faults.includes(x.id)));
    const asksStride = f.role === 'bat' && topics.some((t) => t.name === 'stride');
    if (asksStride && !hitFault) return sheet(`Your stride length was not measured.${seen[0] ? ` What it did measure about your feet: ${one(seen[0])}` : ''}`);
    if (!seen.length && !hitFault) {
      const gone = f.missing.find((m) => topics.some((t) => t.ask.test(m.label)));
      return sheet(`Your ${name} was not measured in this session${gone ? `. ${gone.why}` : `, because it cannot be read ${f.view}. Filming from another angle may show it.`}`);
    }
    const found = hitFault ?? good;
    const draft = [found ? `${found.title}. ${found.detail}` : `Nothing was clearly wrong with your ${name}.`, ...(found ? [] : seen.slice(0, 2).map(one)), hitFault?.drill ? `Try this: ${hitFault.drill}` : ''].filter(Boolean).join(' ');
    if (!DOES.test(q) || !hitFault) return sheet(draft);
    const why = f.facts.find((x) => hitFault.basis.includes(x.key))?.plain;
    return { by: 'model', draft, brief: [`MAIN POINT: ${hitFault.title}. ${hitFault.detail}`, hitFault.drill ? `DRILL: ${hitFault.drill}` : '', why ? `WHY IT MATTERS: ${why}` : ''].filter(Boolean).join('\n'), faulty: new RegExp(topics.map((t) => t.ask.source).join('|'), 'i') };
  }

  // Nothing on the sheet matches. A question about this player gets the main point; any other is general cricket.
  const quick = quickAnswer(f, q);
  if (quick) return sheet(quick);
  if (/\b(i|me|my|mine|am|did)\b/i.test(q) && !/\bhow (do|can|should) i\b/i.test(q)) {
    const main = faults[0];
    return sheet(`I cannot tell that from this session's measurements.${main ? ` What they do show first: ${main.title.toLowerCase()}. ${main.detail}` : ''}`);
  }
  // General cricket questions are not passed to the model: it told a bowler to spin an outswinger.
  return sheet('I can only talk about this session. Ask me about anything it measured, what to work on first, a drill, or a plan for your next net.');
}

const PRAISE = /\b(good|great|excellent|perfect|solid|strong|nice|well done|fine|ideal|positive|strength|correct(ly)?|impressive)\b/i;
const NOT = /\b(not|isn't|aren't|wasn't|no|never|without|but|however|needs?|should|will|would|can|could|more|try|keep|aim|help(s|ing)?|instead|to)\b/i;
/** A sentence that praises the very thing the session found at fault. Advice ("a good way to fix it") is fine. */
export const praisesFault = (s: string, faulty: RegExp | null) => !!faulty && faulty.test(s) && PRAISE.test(s) && !NOT.test(s);
