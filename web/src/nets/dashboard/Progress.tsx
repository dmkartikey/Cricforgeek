// A player's own sessions over time. Nothing here compares them with anyone else.
import { useMemo, useState } from 'react';
import { useTip, useWidth } from '../../components/charts';
import { MiniSelect, Panel } from '../../components/ui';
import type { Session } from '../history';
import { aimOf, aimText, changeText, compare, groupsOf, sharedHeight, trendsOf, workOf, type Change, type Group, type Trend, type Verdict, type WorkState } from './trends';
import { fmt } from './stats';
import './dashboard.css';

const VIEW: Record<Session['view'], string> = { side: 'side-on', front: 'from the front', behind: 'from behind' };
const name = (g: Pick<Group, 'role' | 'hand' | 'view'>) => `${g.role === 'bowl' ? `${g.hand === 'R' ? 'Right' : 'Left'}-arm bowling` : `${g.hand === 'R' ? 'Right' : 'Left'}-handed batting`}, ${VIEW[g.view]}`;
const VERDICT: Record<Verdict, string> = { better: 'Better', worse: 'Worse', changed: 'Changed', same: 'No real change', few: 'Cannot tell yet', rough: 'Too rough to say', different: 'Not comparable', missing: 'Not measured' };
const MARK: Partial<Record<Verdict, string>> = { better: '▲', worse: '▼', changed: '◆', same: '=' };
const STATE: Record<WorkState, [string, Verdict]> = {
  one: ['Just started', 'few'], better: ['Getting better', 'better'], worse: ['Slipping', 'worse'],
  cleared: ['Not flagged now', 'same'], still: ['No clear change', 'same'], unmeasured: ['Not measured last time', 'few'],
};

const Chip = ({ v, text }: { v: Verdict; text?: string }) => <span className={`nd-chip ${v}`}>{MARK[v] && <i aria-hidden="true">{MARK[v]}</i>}{text ?? VERDICT[v]}</span>;

const day = (s: Session) => new Date(s.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
/** The date, with the time added when two sessions share a day. */
const when = (s: Session, all: Session[]) => (all.filter((x) => day(x) === day(s)).length > 1 ? `${day(s)}, ${new Date(s.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : day(s));
const balls = (s: Session) => `${s.reps} ${s.role === 'bowl' ? 'ball' : 'shot'}${s.reps === 1 ? '' : 's'}`;

export default function Progress({ history, onRemove }: { history: Session[]; onRemove: (id: string) => void }) {
  const groups = useMemo(() => groupsOf(history), [history]);
  const [want, setWant] = useState('');
  const g = groups.find((x) => x.id === want) ?? groups[0];
  if (!g) return (
    <Panel title="My progress" sub="Saved in this browser only.">
      <p className="muted">Nothing saved yet. Analyse a session and choose “Save to my progress”. From the second one on, you will see what has changed here.</p>
    </Panel>
  );
  return (
    <>
      <Panel title="My progress" sub="Your sessions against each other, never against other players. Saved in this browser only."
        tools={groups.length > 1 ? <MiniSelect label="Showing" value={g.id} onChange={setWant} options={groups.map((x) => [x.id, `${name(x)} (${x.sessions.length})`])} /> : undefined}>
        <p>{name(g)}: {g.sessions.length === 1 ? 'one session' : `${g.sessions.length} sessions`}.
          {groups.length > 1 && <span className="muted"> Sessions filmed from another angle, or with the other hand or role, are kept apart because the numbers are not comparable.</span>}</p>
        <Work g={g} />
      </Panel>
      {g.sessions.length > 1 ? <><Trends key={`t${g.id}`} g={g} /><Compare key={`c${g.id}`} g={g} /></> : (
        <Panel title="Next time"><p className="muted">Film another session from the same place ({VIEW[g.view]}) and save it, and your changes will show here.</p></Panel>
      )}
      {/* Stay on the same group when its newest session goes. */}
      <Saved history={history} onRemove={(id) => { setWant(g.id); onRemove(id); }} />
    </>
  );
}

function Work({ g }: { g: Group }) {
  const work = useMemo(() => workOf(g), [g]);
  const h = sharedHeight(g.sessions);
  if (!work.length) return <p className="muted">{g.sessions.some((s) => s.f) ? 'Nothing was flagged to work on in these sessions.' : 'These sessions were saved before coaching notes were kept, so there is nothing to track yet.'}</p>;
  return (
    <section className="nd-work" aria-label="What you were told to work on">
      <h3>What you were told to work on</h3>
      <ul>
        {work.map((w) => {
          const [text, v] = STATE[w.state];
          return (
            <li key={w.id}>
              <div className="row"><b>{w.title}</b><Chip v={v} text={text} /></div>
              <p>{w.summary}{w.now && ` It is now “${w.now.toLowerCase()}”.`}</p>
              {w.state !== 'one' && w.parts.filter((p) => p.to).map((p) => (
                <p key={p.key} className="small"><span className="muted">{p.label}:</span> <span className="mono">{val(p.key, p.from, h)} → {val(p.key, p.to!, h)}</span> <span className="muted">since {when(w.since, g.sessions)}. {p.change.why}</span></p>
              ))}
              {w.level === 'safety' && <p className="small">Have a qualified coach look at this one, whatever the numbers do.</p>}
              {w.flagged && w.drill && <p className="small"><b>Drill:</b> {w.drill}</p>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Sessions saved with a height show the text they were saved with; mixed heights fall back to body heights. */
const val = (key: string, m: Session['m'][string], h?: number) => (/^[A-Z]/.test(m.t) ? m.t : fmt(key, m.v, h));

function Trends({ g }: { g: Group }) {
  const list = useMemo(() => trendsOf(g), [g]);
  const h = sharedHeight(g.sessions);
  if (!list.length) return null;
  const first = g.sessions[0], last = g.sessions[g.sessions.length - 1];
  return (
    <Panel title="Over time" sub="Each dot is a session’s typical value, in order. The bar through it is your normal ball-to-ball spread: a change counts only when it is bigger than that.">
      <div className="nd-rows">
        {list.map((t) => (
          <article key={t.key} className="nd-row">
            <header><h3>{t.label}</h3><Chip v={t.change.verdict} /></header>
            <p className="nd-num"><strong>{t.last.c === 'low' ? <span className="nd-rough">≈ {val(t.key, t.last, h)}</span> : val(t.key, t.last, h)}</strong>{t.change.diff != null && <span className="mono">{changeText(t.key, t.change.diff, h)}</span>}<span>since {when(t.from, g.sessions)}</span></p>
            {t.help && <p className="nd-help">{t.help}</p>}
            <Line t={t} h={h} all={g.sessions} />
            <p className="nd-foot">{t.change.why}{t.aim && ` Target: ${aimText(t.key, t.aim, h)}.`}</p>
          </article>
        ))}
      </div>
      <details className="nd-all">
        <summary>The same numbers as a table</summary>
        <div className="tbl-wrap" role="region" aria-label={`Every session from ${day(first)} to ${day(last)}`} tabIndex={0}>
          <table className="tbl nets-tbl nd-tbl">
            <thead><tr><th scope="col">Session</th>{list.map((t) => <th scope="col" key={t.key}>{t.label}</th>)}</tr></thead>
            <tbody>{g.sessions.map((s, i) => (
              <tr key={s.id}><th scope="row" className="nd-rowh">{when(s, g.sessions)}</th>
                {list.map((t) => { const m = t.points[i].m; return <td key={t.key}>{m ? <>{m.c === 'low' ? <span className="nd-rough">≈ {val(t.key, m, h)}</span> : val(t.key, m, h)}{m.sd != null && <span className="muted"> ±{fmt(t.key, m.sd, h)}</span>}</> : <span className="nd-blank">not measured</span>}</td>; })}</tr>
            ))}</tbody>
          </table>
        </div>
      </details>
    </Panel>
  );
}

function Line({ t, h, all }: { t: Trend; h?: number; all: Session[] }) {
  const { ref, w } = useWidth(320);
  const { tip, show, hide } = useTip();
  const [hot, setHot] = useState<number | null>(null);
  const H = 116, L = 8, R = 8, T = 10, B = 22;
  const pts = t.points.map((p, i) => ({ ...p, i }));
  const have = pts.filter((p) => p.m);
  let lo = Math.min(...have.map((p) => p.m!.v - (p.m!.sd ?? 0))), hi = Math.max(...have.map((p) => p.m!.v + (p.m!.sd ?? 0)));
  const span = Math.max(hi - lo, 1e-6);
  if (t.aim) {
    if (Number.isFinite(t.aim.lo)) lo = Math.max(Math.min(lo, t.aim.lo), lo - 2 * span);
    if (Number.isFinite(t.aim.hi)) hi = Math.min(Math.max(hi, t.aim.hi), hi + 2 * span);
  }
  const pad = Math.max((hi - lo) * 0.08, 1e-6); lo -= pad; hi += pad;
  const n = pts.length;
  const x = (i: number) => L + 6 + (w - L - R - 12) * (i / Math.max(1, n - 1));
  const y = (v: number) => Math.max(T, Math.min(H - B, T + (H - T - B) * (1 - (v - lo) / (hi - lo))));
  const zone = t.aim && { top: y(Number.isFinite(t.aim.hi) ? t.aim.hi : hi), bot: y(t.aim.lo) };
  let d = '';
  for (const p of pts) if (p.m) d += `${d && pts[p.i - 1]?.m ? 'L' : 'M'}${x(p.i).toFixed(1)},${y(p.m.v).toFixed(1)}`;
  const pick = (e: React.MouseEvent<SVGSVGElement>) => {
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
    return pts.reduce((b, p) => (Math.abs(x(p.i) - px) < Math.abs(x(b) - px) ? p.i : b), 0);
  };
  return (
    <div ref={ref} className="nd-dots">
      <svg width={w} height={H} role="img" aria-label={`${t.label} over ${have.length} sessions, from ${val(t.key, t.first, h)} to ${val(t.key, t.last, h)}. Every value is in the table below.`}
        onMouseLeave={() => { hide(); setHot(null); }}
        onMouseMove={(e) => {
          const i = pick(e), { m, s } = pts[i];
          setHot(i);
          show({ x: e.clientX, y: e.clientY, title: when(s, all), rows: m ? [{ label: t.label, value: `${m.c === 'low' ? '≈ ' : ''}${val(t.key, m, h)}` }, ...(m.sd != null ? [{ label: 'Spread', value: `±${fmt(t.key, m.sd, h)}` }] : []), { label: 'Measured on', value: m.n != null ? `${m.n} of ${s.reps}` : balls(s) }] : [{ label: t.label, value: 'Not measured' }] });
        }}>
        {zone && zone.bot - zone.top > 0.5 && <rect className="nd-zone" x={L} width={Math.max(0, w - L - R)} y={zone.top} height={zone.bot - zone.top} />}
        <line className="nd-axis" x1={L} x2={w - R} y1={H - B + 4} y2={H - B + 4} />
        {hot != null && <line className="nd-cross" x1={x(hot)} x2={x(hot)} y1={T - 4} y2={H - B + 4} />}
        {have.map((p) => p.m!.sd != null && <line key={p.s.id} className="nd-sd" x1={x(p.i)} x2={x(p.i)} y1={y(p.m!.v + p.m!.sd!)} y2={y(p.m!.v - p.m!.sd!)} />)}
        <path className="nd-line" d={d} />
        {pts.map((p) => (p.m
          ? <circle key={p.s.id} className={`nd-dot${p.m.c === 'low' ? ' rough' : ''}`} cx={x(p.i)} cy={y(p.m.v)} r={5} />
          : <line key={p.s.id} className="nd-gap" x1={x(p.i) - 3} x2={x(p.i) + 3} y1={H - B + 4} y2={H - B + 4} />))}
        <text className="nd-ax" x={L} y={H - 4}>{day(pts[0].s)}</text>
        <text className="nd-ax" x={w - R} y={H - 4} textAnchor="end">{day(pts[n - 1].s)}</text>
      </svg>
      {tip}
    </div>
  );
}

function Compare({ g }: { g: Group }) {
  const list = g.sessions;
  const [ida, setA] = useState(list[list.length - 2].id), [idb, setB] = useState(list[list.length - 1].id);
  // Removing a session can take away the one chosen here.
  const x = list.find((s) => s.id === ida) ?? list[list.length - 2], y = list.find((s) => s.id === idb) ?? list[list.length - 1];
  const [a, b] = Date.parse(x.at) <= Date.parse(y.at) ? [x, y] : [y, x];
  const h = sharedHeight([a, b]);
  const keys = [...new Set([...Object.keys(b.m), ...Object.keys(a.m)])];
  const opts = [...list].reverse().map((s): [string, string] => [s.id, `${when(s, list)} (${balls(s)})`]);
  const rows: { k: string; c: Change }[] = keys.map((k) => ({ k, c: compare(k, a.m[k], b.m[k], h) }));
  const count = (v: Verdict) => rows.filter((r) => r.c.verdict === v).length;
  return (
    <Panel flush title="Compare two sessions" sub="The older one is always on the left."
      tools={<><MiniSelect label="First" value={x.id} options={opts} onChange={setA} /><MiniSelect label="Second" value={y.id} options={opts} onChange={setB} /></>}>
      {a.id === b.id ? <p className="empty">Choose two different sessions.</p> : (
        <>
          <p className="nd-pad" role="status">{count('better')} better, {count('worse')} worse, {count('changed')} changed without being better or worse, {count('same')} with no real change{count('few') + count('rough') > 0 ? `, ${count('few') + count('rough')} that cannot be judged` : ''}{count('missing') + count('different') > 0 ? `, ${count('missing') + count('different')} with nothing to compare` : ''}.</p>
          <div className="tbl-wrap" role="region" aria-label={`${when(a, list)} compared with ${when(b, list)}`} tabIndex={0}>
            <table className="tbl nets-tbl nd-cmp">
              <thead><tr><th scope="col">Measurement</th><th scope="col">{when(a, list)}</th><th scope="col">{when(b, list)}</th><th scope="col">Change</th><th scope="col" className="left">What it means</th></tr></thead>
              <tbody>{rows.map(({ k, c }) => {
                const aim = aimOf(k, b.m[k], a.m[k]);
                const cell = (m?: Session['m'][string]) => (m ? <>{m.c === 'low' ? <span className="nd-rough">≈ {val(k, m, h)}</span> : val(k, m, h)}{m.sd != null && <span className="muted"> ±{fmt(k, m.sd, h)}</span>}</> : <span className="nd-blank">not measured</span>);
                return (
                  <tr key={k}>
                    <th scope="row" className="nd-rowh">{(b.m[k] ?? a.m[k]).l}{aim && <small>Target: {aimText(k, aim, h)}</small>}</th>
                    <td>{cell(a.m[k])}</td><td>{cell(b.m[k])}</td>
                    <td>{c.diff != null ? changeText(k, c.diff, h) : '–'}</td>
                    <td className="left txt nd-why"><Chip v={c.verdict} /> {c.why}</td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
        </>
      )}
    </Panel>
  );
}

function Saved({ history, onRemove }: { history: Session[]; onRemove: (id: string) => void }) {
  const [ask, setAsk] = useState('');
  const list = [...history].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return (
    <Panel title="Saved sessions">
      <ul className="nd-saved">
        {list.map((s) => (
          <li key={s.id}>
            <span><b>{when(s, list)}</b><small>{name(s)} · {balls(s)}</small></span>
            {ask === s.id ? (
              <span className="row"><span className="small">Remove for good?</span>
                <button type="button" className="btn" onClick={() => { setAsk(''); onRemove(s.id); }}>Remove</button>
                <button type="button" className="btn" autoFocus onClick={() => setAsk('')}>Keep</button></span>
            ) : <button type="button" className="link-btn" aria-label={`Remove the session of ${when(s, list)}`} onClick={() => setAsk(s.id)}>Remove</button>}
          </li>
        ))}
      </ul>
    </Panel>
  );
}
