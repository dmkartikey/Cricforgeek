// The full stats of one session: how many balls, how repeatable, and every measurement ball by ball.
import { useMemo, useState, type ReactNode } from 'react';
import { useTip, useWidth } from '../../components/charts';
import { Panel } from '../../components/ui';
import type { Analysis, Confidence } from '../core/types';
import { clock, fmt, fmtRange, kindsOf, momentOf, rowsOf, standouts, totals, type Cell, type Row, type Steady } from './stats';
import './dashboard.css';

const CONF: Record<Confidence, string> = { high: 'Reliable', medium: 'Fair', low: 'Rough' };
const STEADY: Record<Steady, string> = { steady: 'Very repeatable', some: 'Some change', lots: 'Changes a lot' };

export default function SessionDashboard({ analysis: a, onSeek, onRep }: { analysis: Analysis; onSeek: (t: number) => void; onRep: (n: number) => void }) {
  const rows = useMemo(() => rowsOf(a), [a]);
  const sum = useMemo(() => totals(a, rows), [a, rows]);
  const { best, odd } = useMemo(() => standouts(rows, a.reps), [a, rows]);
  const [on, setOn] = useState<number | null>(null);
  const one = a.role === 'bowl' ? 'ball' : 'shot', many = `${one}s`, One = one[0].toUpperCase() + one.slice(1);
  const n = a.reps.length;
  if (!n) return null;

  const open = (num: number, t?: number | null) => {
    const r = a.reps.find((x) => x.n === num);
    const when = t ?? (r && momentOf(r));
    setOn(num); onRep(num);
    if (when != null) onSeek(when);
  };
  const have = rows.filter((r) => r.n), none = rows.filter((r) => !r.n);
  const kinds = kindsOf(a.reps);

  return (
    <>
      <Panel title="Session at a glance" sub={`Your own numbers from this video. Target ranges come from published research and coaching practice, not from other players.`}>
        <dl className="nd-tiles">
          <Tile label={n === 1 ? `${One} found` : `${One}s found`} value={String(n)}>
            {sum.over != null ? `Over ${clock(sum.over)} of video, from the first to the last.` : 'Save it and film more to see how repeatable you are.'}
          </Tile>
          {sum.of > 0 && <Tile label="In the target range" value={`${sum.hit} of ${sum.of}`}>Measurements that landed where coaches like to see them. Rough ones are left out.</Tile>}
          {sum.steadiest && <Tile label="Most repeatable" value={`±${fmt(sum.steadiest.key, sum.steadiest.sd!, a.heightM)}`}><b>{sum.steadiest.label}</b>: this changes least from {one} to {one}.</Tile>}
          {sum.loosest && <Tile label="Changes most" value={`±${fmt(sum.loosest.key, sum.loosest.sd!, a.heightM)}`}><b>{sum.loosest.label}</b>: this changes most from {one} to {one}.</Tile>}
          <Tile label="Measured" value={`${sum.taken} of ${sum.possible}`}>{sum.rough ? `${sum.rough} of them ${sum.rough === 1 ? 'is a rough estimate' : 'are rough estimates'}. ` : ''}{sum.taken < sum.possible ? 'The rest could not be seen clearly, so they are left blank.' : 'Nothing was left out.'}</Tile>
        </dl>
      </Panel>

      <Panel title={n === 1 ? `Your ${one}` : `Every ${one} in the session`} sub={`Choose a ${one} to see it in the video.`}>
        {n > 1 && <Rail a={a} on={on} open={open} one={One} />}
        <ol className="nd-balls">
          {a.reps.map((r) => {
            const t = momentOf(r);
            const note = best?.n === r.n ? 'Closest to target' : odd?.n === r.n ? 'Least typical' : null;
            return (
              <li key={r.n}>
                <button type="button" className={`nd-ball${on === r.n ? ' on' : ''}`} aria-pressed={on === r.n} onClick={() => open(r.n)}>
                  <b>{One} {r.n}</b>
                  <span className="mono">{t != null ? clock(t) : 'no time'}</span>
                  {r.kind && <span>{r.kind}</span>}
                  {note && <em>{note}</em>}
                </button>
              </li>
            );
          })}
        </ol>
        {n >= 3 && (
          <div className="nd-pair">
            <div>
              <h3>Closest to the target ranges</h3>
              {best
                ? <p><button type="button" className="link-btn" onClick={() => open(best.n)}>{One} {best.n}</button> had {best.hit} of {best.of} measurements in range. This is about technique only: it does not know where the ball went.</p>
                : <p>No single {one} stood above the rest, or too few measurements were clear enough to say.</p>}
            </div>
            <div>
              <h3>Least like your usual {one}</h3>
              {odd
                ? <p><button type="button" className="link-btn" onClick={() => open(odd.n)}>{One} {odd.n}</button> was the most different: {odd.reasons.map((x, i) => <span key={x.label}>{i ? ' and ' : ''}{x.label.toLowerCase()} {x.text} (usually {x.usual})</span>)}. Watch it: it may be a different kind of {one}, or a misread.</p>
                : <p>{n < 4 ? `It takes at least four ${many} to say what is usual for you.` : `None stood out. Your ${many} were alike.`}</p>}
            </div>
          </div>
        )}
      </Panel>

      {kinds.some((k) => k.kind) && n > 1 && <Kinds a={a} rows={have} kinds={kinds} one={one} open={open} />}

      <Panel title={n > 1 ? `Measurements, ${one} by ${one}` : 'Measurements'}
        sub={n > 1 ? `Typical is the middle value of your session. ± is how far a usual ${one} sits from your average: smaller means more repeatable.` : undefined}>
        {n > 1 && (
          <div className="nd-key" aria-label="Key to the charts">
            <span><i className="nd-k dot" />Measured</span><span><i className="nd-k ring" />Rough estimate</span>
            <span><i className="nd-k gap" />Not measured</span><span><i className="nd-k zone" />Target range</span>
          </div>
        )}
        <div className="nd-rows">
          {have.map((r) => <Measure key={r.id} r={r} a={a} one={One} open={open} on={on} />)}
        </div>
        {none.length > 0 && (
          <div className="nd-none">
            <h3>Not measured in this video</h3>
            <ul>{none.map((r) => <li key={r.id}><b>{r.label}</b>{r.cells.find((c) => c.why)?.why ? `: ${r.cells.find((c) => c.why)!.why}` : ''}</li>)}</ul>
          </div>
        )}
        {n > 1 && have.length > 0 && <AllNumbers rows={have} a={a} one={One} open={open} />}
      </Panel>
    </>
  );
}

function Tile({ label, value, children }: { label: string; value: string; children: ReactNode }) {
  return <div className="nd-tile"><dt>{label}</dt><dd><strong>{value}</strong><span>{children}</span></dd></div>;
}

/** Where the balls fall in the video. A picture of the list below it, which does the same for keyboards. */
function Rail({ a, on, open, one }: { a: Analysis; on: number | null; open: (n: number) => void; one: string }) {
  const { tip, show, hide } = useTip();
  const at = a.reps.map((r) => ({ n: r.n, t: momentOf(r), kind: r.kind })).filter((x): x is { n: number; t: number; kind: string | undefined } => x.t != null);
  if (at.length < 2) return null;
  const lo = Math.min(...at.map((x) => x.t)), hi = Math.max(...at.map((x) => x.t));
  const pos = (t: number) => (hi > lo ? ((t - lo) / (hi - lo)) * 100 : 50);
  const nearest = (e: React.MouseEvent<HTMLDivElement>) => {
    const b = e.currentTarget.getBoundingClientRect(), p = ((e.clientX - b.left) / b.width) * 100;
    return at.reduce((x, y) => (Math.abs(pos(y.t) - p) < Math.abs(pos(x.t) - p) ? y : x));
  };
  return (
    <div className="nd-rail-wrap" aria-hidden="true">
      <div className="nd-rail" onClick={(e) => open(nearest(e).n)} onMouseLeave={hide}
        onMouseMove={(e) => { const x = nearest(e); show({ x: e.clientX, y: e.clientY, title: `${one} ${x.n}`, rows: [{ label: 'Time in video', value: clock(x.t) }, ...(x.kind ? [{ label: 'Type', value: x.kind }] : [])] }); }}>
        {at.map((x) => <i key={x.n} className={on === x.n ? 'on' : ''} style={{ left: `${pos(x.t)}%` }} />)}
      </div>
      <div className="nd-rail-ax mono"><span>{clock(lo)}</span><span>{clock(hi)}</span></div>
      {tip}
    </div>
  );
}

function Kinds({ a, rows, kinds, one, open }: { a: Analysis; rows: Row[]; kinds: ReturnType<typeof kindsOf>; one: string; open: (n: number) => void }) {
  // The measurements with the most to compare; each kind's typical value comes from its own balls only.
  const cols = [...rows].sort((p, q) => q.n - p.n).slice(0, 4);
  const per = kinds.map((k) => ({ k, rows: rowsOf({ heightM: a.heightM, reps: a.reps.filter((r) => k.reps.includes(r.n)) }) }));
  return (
    <Panel flush title={a.role === 'bowl' ? 'Types of delivery' : 'Types of shot'}
      sub={a.role === 'bowl' ? 'Read from how fast the arm moves. It is a guess at pace or spin, not a speed gun.' : 'Read from whether you stepped forward or back.'}>
      <div className="tbl-wrap" role="region" aria-label="Typical values for each type" tabIndex={0}>
        <table className="tbl nets-tbl">
          <thead><tr><th scope="col">Type</th><th scope="col">How many</th>{cols.map((c) => <th scope="col" key={c.id}>{c.label}</th>)}<th scope="col">Watch one</th></tr></thead>
          <tbody>
            {per.map(({ k, rows: own }) => (
              <tr key={k.kind ?? 'none'}>
                <th scope="row" className="nd-rowh">{k.kind ?? 'Could not tell'}</th>
                <td>{k.n} <span className="muted">({Math.round((100 * k.n) / a.reps.length)}%)</span></td>
                {cols.map((c) => { const r = own.find((x) => x.id === c.id); return <td key={c.id}>{r?.n ? <Value text={r.text} rough={r.conf === 'low'} /> : <Blank />}</td>; })}
                <td><button type="button" className="link-btn" onClick={() => open(k.reps[0])}>{one === 'ball' ? 'Ball' : 'Shot'} {k.reps[0]}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

function Value({ text, rough }: { text: string; rough: boolean }) {
  return rough ? <span className="nd-rough">≈ {text}<span className="sr"> (rough estimate)</span></span> : <>{text}</>;
}
const Blank = ({ why }: { why?: string }) => <span className="nd-blank" title={why}>not measured</span>;

function Measure({ r, a, one, open, on }: { r: Row; a: Analysis; one: string; open: (n: number, t?: number | null) => void; on: number | null }) {
  const lots = a.reps.length > 1;
  const band = r.band && `${fmtRange(r.key, r.band.lo, r.band.hi, a.heightM)} (${r.band.label})`;
  return (
    <article className={`nd-row${r.conf === 'low' ? ' rough' : ''}`}>
      <header>
        <h3>{r.label}</h3>
        <span className={`nets-conf ${r.conf}`} title={r.cells.find((c) => c.why && c.conf === r.conf)?.why}>{CONF[r.conf!]}</span>
      </header>
      <p className="nd-num"><strong><Value text={r.text} rough={r.conf === 'low'} /></strong>
        {r.sd != null && <span className="mono">±{fmt(r.key, r.sd, a.heightM)}</span>}
        {r.steady && <span>{STEADY[r.steady]}</span>}</p>
      <p className="nd-help">{r.help}</p>
      {lots && r.n > 1 && <Dots r={r} one={one} open={open} on={on} />}
      <p className="nd-foot">
        {band && <>Target: {band}. {lots && r.inBand != null && <>{r.inBand} of {r.n} in range. </>}</>}
        {lots && r.n < a.reps.length && <>Measured on {r.n} of {a.reps.length}.</>}
      </p>
    </article>
  );
}

/** One dot per ball, in order. The table below gives the same numbers as text and by keyboard. */
function Dots({ r, one, open, on }: { r: Row; one: string; open: (n: number, t?: number | null) => void; on: number | null }) {
  const { ref, w } = useWidth(320);
  const { tip, show, hide } = useTip();
  const [hot, setHot] = useState<number | null>(null);
  const H = 92, L = 6, R = 6, T = 10, B = 22;
  const vals = r.cells.filter((c) => c.value != null).map((c) => c.value!);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  // Show the near edge of the target range, without letting a distant one squash the dots.
  const span = Math.max(hi - lo, 1e-6);
  if (r.band) {
    if (Number.isFinite(r.band.lo)) lo = Math.max(Math.min(lo, r.band.lo), lo - 2 * span);
    if (Number.isFinite(r.band.hi)) hi = Math.min(Math.max(hi, r.band.hi), hi + 2 * span);
  }
  const pad = Math.max((hi - lo) * 0.08, 1e-6); lo -= pad; hi += pad;
  const n = r.cells.length;
  const x = (i: number) => L + 6 + ((w - L - R - 12) * (n === 1 ? 0.5 : i / (n - 1)));
  const y = (v: number) => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
  const rad = n > 30 && w < 420 ? 4 : 5;
  const zone = r.band && { top: Math.max(T, Math.min(H - B, y(r.band.hi))), bot: Math.max(T, Math.min(H - B, y(r.band.lo))) };
  const pick = (e: React.MouseEvent<SVGSVGElement>) => {
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
    return r.cells.reduce((b, _, i) => (Math.abs(x(i) - px) < Math.abs(x(b) - px) ? i : b), 0);
  };
  const said = (c: Cell) => (c.value == null ? 'Not measured' : c.conf === 'low' ? `≈ ${c.text} (rough)` : c.text);
  return (
    <div ref={ref} className="nd-dots click">
      <svg width={w} height={H} role="img" aria-label={`${r.label} for each ${one.toLowerCase()}. Typical ${r.text}. Every value is in the table at the end of this section.`}
        onClick={(e) => { const c = r.cells[pick(e)]; open(c.n, c.at); }} onMouseLeave={() => { hide(); setHot(null); }}
        onMouseMove={(e) => { const i = pick(e), c = r.cells[i]; setHot(i); show({ x: e.clientX, y: e.clientY, title: `${one} ${c.n}`, rows: [{ label: r.label, value: said(c) }] }); }}>
        {zone && zone.bot - zone.top > 0.5 && <rect className="nd-zone" x={L} width={Math.max(0, w - L - R)} y={zone.top} height={zone.bot - zone.top} />}
        <line className="nd-axis" x1={L} x2={w - R} y1={H - B + 4} y2={H - B + 4} />
        {hot != null && <line className="nd-cross" x1={x(hot)} x2={x(hot)} y1={T - 4} y2={H - B + 4} />}
        {r.cells.map((c, i) => (c.value == null
          ? <line key={c.n} className="nd-gap" x1={x(i) - 3} x2={x(i) + 3} y1={H - B + 4} y2={H - B + 4} />
          : <circle key={c.n} className={`nd-dot${c.conf === 'low' ? ' rough' : ''}${on === c.n ? ' on' : ''}`} cx={x(i)} cy={y(c.value)} r={on === c.n ? rad + 2 : rad} />))}
        <text className="nd-ax" x={L} y={H - 4}>{one} {r.cells[0].n}</text>
        <text className="nd-ax" x={w - R} y={H - 4} textAnchor="end">{one} {r.cells[n - 1].n}</text>
      </svg>
      {tip}
    </div>
  );
}

function AllNumbers({ rows, a, one, open }: { rows: Row[]; a: Analysis; one: string; open: (n: number, t?: number | null) => void }) {
  return (
    <details className="nd-all">
      <summary>All the numbers in one table</summary>
      <p className="muted small">≈ marks a rough estimate. Choose a value to see the frame it was read from.</p>
      <div className="tbl-wrap" role="region" aria-label={`Every measurement for every ${one.toLowerCase()}`} tabIndex={0}>
        <table className="tbl nets-tbl nd-tbl">
          <thead><tr><th scope="col">{one}</th>{rows.map((r) => <th scope="col" key={r.id}>{r.label}</th>)}</tr></thead>
          <tbody>
            {a.reps.map((rep, i) => (
              <tr key={rep.n}>
                <th scope="row" className="nd-rowh"><button type="button" className="link-btn" onClick={() => open(rep.n)}>{one} {rep.n}</button></th>
                {rows.map((r) => {
                  const c = r.cells[i];
                  return <td key={r.id}>{c.value == null ? <Blank why={c.why} />
                    : c.at != null ? <button type="button" className="nd-cell" onClick={() => open(c.n, c.at)}><Value text={c.text} rough={c.conf === 'low'} /></button>
                      : <Value text={c.text} rough={c.conf === 'low'} />}</td>;
                })}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr><th scope="row" className="nd-rowh">Typical</th>{rows.map((r) => <td key={r.id}><Value text={r.text} rough={r.conf === 'low'} /></td>)}</tr>
            <tr><th scope="row" className="nd-rowh">Spread (±)</th>{rows.map((r) => <td key={r.id}>{r.sd != null ? fmt(r.key, r.sd, a.heightM) : <span className="nd-blank">too few</span>}</td>)}</tr>
          </tfoot>
        </table>
      </div>
    </details>
  );
}
