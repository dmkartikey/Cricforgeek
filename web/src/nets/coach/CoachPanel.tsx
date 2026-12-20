// The coach: the written report first (always there, no download), then a chat about the same session.
// Suggested questions are answered from the fact sheet by fixed rules; free questions go to a language model
// that runs on this device, once the player has chosen to download it.
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { Panel, Region } from '../../components/ui';
import type { Analysis, Confidence } from '../core/types';
import type { Session } from '../history';
import { buildFacts, type Facts } from './facts';
import { askCoach, ChatEngine, downloaded, support, type Support } from './llm';
import { DOWNLOAD_MB, MODEL_NAME, tryingChat } from './models';
import type { Msg } from './protocol';
import { quickAnswer, suggestions, type Suggestion } from './quick';
import { reportText, writeReport, type Item } from './report';
import { route, type Route } from './route';
import './coach.css';

const CONF: Record<Confidence, string> = { high: 'Reliable', medium: 'Fair', low: 'Rough' };
const TONE = { good: 'Strength', fix: 'Work on', watch: 'Worth a look', safety: 'See a coach' } as const;

export default function CoachPanel({ analysis, history, onSeek }: { analysis: Analysis; history: Session[]; onSeek: (t: number) => void }) {
  const facts = useMemo(() => buildFacts(analysis, history), [analysis, history]);
  const report = useMemo(() => writeReport(facts), [facts]);
  const [copied, setCopied] = useState('');
  const copy = async () => {
    try { await navigator.clipboard.writeText(reportText(report)); setCopied('Copied'); } catch { setCopied('Copying is blocked here'); }
    setTimeout(() => setCopied(''), 2000);
  };
  return (
    <Panel title="Your coach's report" sub="Written from this session's own measurements."
      right={<button type="button" className="btn" onClick={copy}><span aria-live="polite">{copied || 'Copy report'}</span></button>}>
      <p className="coach-summary">{report.summary}</p>
      {report.sections.map((s) => {
        const List = s.ordered ? 'ol' : 'ul';
        return (
          <section key={s.id} className={`coach-sec ${s.id}`} aria-label={s.title}>
            <h3>{s.title}</h3>
            {s.intro && <p className="coach-intro">{s.intro}</p>}
            {s.items.length > 0 && <List className={s.ordered ? 'coach-list steps' : 'coach-list'}>{s.items.map((x, i) => <Point key={i} x={x} onSeek={onSeek} />)}</List>}
          </section>
        );
      })}
      {facts.facts.length > 0 && <Stats facts={facts} onSeek={onSeek} />}
      <Chat facts={facts} analysis={analysis} />
    </Panel>
  );
}

function Point({ x, onSeek }: { x: Item; onSeek: (t: number) => void }) {
  const named = x.tone && x.head;
  return (
    <li className={x.tone ? `coach-point ${x.tone}` : undefined}>
      {named && <span className="coach-head"><b>{x.head}</b>{x.tone === 'safety' && <span className="nets-tag">{TONE.safety}</span>}
        {x.at != null && <button type="button" className="link-btn" aria-label={`Show me: ${x.head}`} onClick={() => onSeek(x.at!)}>Show me</button>}</span>}
      <span>{!named && x.head && <b>{x.head}. </b>}{x.text}</span>
      {x.drill && <span className="coach-drill"><b>Drill:</b> {x.drill}</span>}
    </li>
  );
}

function Stats({ facts, onSeek }: { facts: Facts; onSeek: (t: number) => void }) {
  return (
    <details className="coach-stats">
      <summary>Every number from this session, and what it means</summary>
      <Region name="Every number from this session">
        <table className="tbl nets-tbl">
          <thead><tr><th className="l" scope="col">Measurement</th><th scope="col">{facts.reps > 1 ? 'Typical' : 'Value'}</th>{facts.reps > 1 && <th scope="col">Lowest to highest</th>}<th className="l" scope="col">What it means</th><th scope="col">Confidence</th><th scope="col"><span className="coach-sr">Video</span></th></tr></thead>
          <tbody>{facts.facts.map((x) => (
            <tr key={x.key}>
              <th className="l" scope="row">{x.label}</th>
              <td className="mono nets-val">{x.text}</td>
              {facts.reps > 1 && <td className="mono">{x.range ? `${x.range.lo} to ${x.range.hi}` : 'Same each time'}</td>}
              <td className="l coach-mean">{x.plain}{x.verdict && <b> {x.verdict}.</b>}</td>
              <td><span className={`nets-conf ${x.conf}`} title={x.why}>{CONF[x.conf]}</span></td>
              <td>{x.at != null && <button type="button" className="link-btn" aria-label={`Show the frame for ${x.label.toLowerCase()}`} onClick={() => onSeek(x.at!)}>Frame</button>}</td>
            </tr>))}</tbody>
        </table>
      </Region>
    </details>
  );
}

type Line = Msg & { from?: 'sheet' | 'model'; note?: string };
type Stage = 'off' | 'loading' | 'on' | 'removing';

function Chat({ facts, analysis }: { facts: Facts; analysis: Analysis }) {
  const id = useId();
  const [lines, setLines] = useState<Line[]>([]);
  const [live, setLive] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [can, setCan] = useState<Support | null>(null);
  const [here, setHere] = useState(false);
  const [stage, setStage] = useState<Stage>('off');
  const [frac, setFrac] = useState(0);
  const [err, setErr] = useState('');
  const engine = useRef<ChatEngine | null>(null);
  const abort = useRef<AbortController | null>(null);
  const log = useRef<HTMLDivElement>(null);
  const busy = live != null;

  useEffect(() => {
    let on = true;
    setStage('off');
    if (tryingChat()) support().then(async (s) => { const d = s.ok && (await downloaded(s.f16)); if (on) { setCan(s); setHere(d); } });
    return () => { on = false; abort.current?.abort(); engine.current?.close(); engine.current = null; };
  }, []);
  // A new analysis is a new conversation.
  useEffect(() => { abort.current?.abort(); setLines([]); setErr(''); }, [analysis]);
  useEffect(() => { const l = log.current; if (l) l.scrollTop = l.scrollHeight; }, [lines, live]);

  const start = async () => {
    if (!can?.ok) return;
    setErr(''); setFrac(0); setStage('loading');
    const a = (abort.current = new AbortController());
    engine.current ??= new ChatEngine();
    try { await engine.current.load(can.f16, setFrac, a.signal); setStage('on'); setHere(true); } catch (e) {
      setStage('off');
      if (!(e instanceof DOMException && e.name === 'AbortError')) setErr(`The chat model could not start: ${e instanceof Error ? e.message : String(e)} The report and the suggested questions still work.`);
    }
  };
  const remove = async () => {
    setErr(''); setStage('removing');
    try { await (engine.current ??= new ChatEngine()).remove(); setHere(false); } catch (e) { setErr(`The model could not be deleted: ${e instanceof Error ? e.message : String(e)}`); }
    engine.current?.close(); engine.current = null; setStage('off');
  };

  const ask = async (text: string, which?: Suggestion['id']) => {
    const question = text.trim();
    if (!question || busy) return;
    setErr('');
    const add = (...l: Line[]) => setLines((p) => [...p, ...l]);
    const r: Route = which ? { by: 'sheet', text: quickAnswer(facts, question, which)! } : route(facts, analysis, question);
    add({ role: 'user', content: question });
    if (r.by === 'sheet') { add({ role: 'assistant', from: 'sheet', content: r.text }); return; }
    // Without the model the checked answer stands on its own.
    if (stage !== 'on') { add({ role: 'assistant', from: 'sheet', content: r.draft }); return; }
    setLive('');
    const a = (abort.current = new AbortController());
    try {
      const got = await askCoach(engine.current!, r, question, setLive, a.signal);
      const note = got.stopped ? 'Stopped.' : '';
      add({ role: 'assistant', from: got.from, content: got.text || r.draft, note: note || undefined });
    } catch (e) {
      setErr(`The chat model stopped: ${e instanceof Error ? e.message : String(e)}`);
      if (!engine.current?.ready) setStage('off');
    } finally { setLive(null); }
  };
  const submit = (e: FormEvent) => { e.preventDefault(); const t = q; if (!t.trim() || busy) return; setQ(''); ask(t); };

  return (
    <section className="coach-chat" aria-labelledby={`${id}-h`}>
      <h3 id={`${id}-h`}>Ask the coach</h3>
      <div className="coach-asks" role="group" aria-label="Suggested questions">
        {suggestions(facts).map((s) => <button key={s.id} type="button" className="btn" disabled={busy} onClick={() => ask(s.q, s.id)}>{s.q}</button>)}
      </div>
      {(lines.length > 0 || busy) && (
        <div ref={log} className="coach-log" role="log" aria-label="Conversation with the coach" aria-busy={busy} tabIndex={0}>
          {lines.map((l, i) => (
            <div key={i} className={`coach-line ${l.role}`}>
              <span className="coach-who">{l.role === 'user' ? 'You' : 'Coach'}{l.from && <span className="muted"> · {l.from === 'sheet' ? 'from your report' : 'chat model, can be wrong'}</span>}</span>
              <p>{l.content}</p>
              {l.note && <p className="coach-note">{l.note}</p>}
            </div>
          ))}
          {busy && <div className="coach-line assistant"><span className="coach-who">Coach</span><p>{live || 'Thinking…'}</p></div>}
        </div>
      )}
      <form className="coach-form" onSubmit={submit}>
        <label className="coach-sr" htmlFor={`${id}-q`}>Your question</label>
        <input id={`${id}-q`} className="nets-input" value={q} maxLength={500} autoComplete="off" onChange={(e) => setQ(e.target.value)} placeholder="Ask about this session, such as: why does my head fall over?" />
        {busy ? <button type="button" className="btn" onClick={() => abort.current?.abort()}>Stop</button> : <button type="submit" className="btn primary" disabled={!q.trim()}>Ask</button>}
      </form>
      {err && <div className="notice" role="alert">{err}</div>}
      {can && !can.ok && <p className="coach-model muted">{can.why} The report and the suggested questions work without it.</p>}
      {can?.ok && (
        <div className="coach-model">
          {stage === 'off' && <>
            <p>{here ? `The chat model (${MODEL_NAME}) is on this device.` : `To ask anything in your own words, the coach needs a free chat model (${MODEL_NAME}). It is a ${DOWNLOAD_MB} MB download, once, and needs about 2 GB of free memory, so use Wi-Fi. It runs on this device: your questions are not sent anywhere.`}</p>
            <span className="row"><button type="button" className="btn" onClick={start}>{here ? 'Start the chat model' : `Download the chat model (${DOWNLOAD_MB} MB)`}</button>
              {here && <button type="button" className="link-btn" onClick={remove}>Delete it from this device</button>}</span>
          </>}
          {stage === 'loading' && <span className="row">
            <span className="nets-progress" role="progressbar" aria-label="Loading the chat model" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(frac * 100)}>
              <i style={{ width: `${frac * 100}%` }} /><span>{here ? 'Starting' : 'Downloading'} the chat model {Math.round(frac * 100)}%</span></span>
            <button type="button" className="btn" onClick={() => abort.current?.abort()}>Stop</button></span>}
          {stage === 'on' && <p className="muted">Chat model ready, running on this device. This is a test: it can turn advice the wrong way round, so trust the report above. <button type="button" className="link-btn" disabled={busy} onClick={remove}>Delete the model</button></p>}
          {stage === 'removing' && <p className="muted">Deleting the chat model…</p>}
        </div>
      )}
    </section>
  );
}
