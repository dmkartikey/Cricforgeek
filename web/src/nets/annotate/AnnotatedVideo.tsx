import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Seg } from '../../components/ui';
import type { Analysis } from '../core/types';
import { cannotSave, saveVideo, speedWords } from './export';
import { clipsFor, rateFor, type Part, type Stop } from './notes';
import { LEVEL_WORD, paintScene } from './paint';
import './annotate.css';

type Mode = 'paused' | 'playing' | /** Stopped on a note, about to carry on by itself. */ 'reading';
type Saving = { share: number; what: string } | null;

/** Each ball or shot slowed down, stopping on the frames worth talking about. */
export default function AnnotatedVideo({ url, analysis, parts, front }: { url: string; analysis: Analysis; parts: Part[]; front: 'L' | 'R' }) {
  const [findings, setFindings] = useState(true);
  const [measurements, setMeasurements] = useState(true);
  const [skeleton, setSkeleton] = useState(true);
  const [speed, setSpeed] = useState('0.25');
  const [n, setN] = useState(0);
  const [mode, setMode] = useState<Mode>('paused');
  const [stop, setStop] = useState<Stop | null>(null);
  const [saving, setSaving] = useState<Saving>(null);
  const [saved, setSaved] = useState<{ href: string; name: string } | null>(null);
  const [msg, setMsg] = useState('');
  const video = useRef<HTMLVideoElement>(null), canvas = useRef<HTMLCanvasElement>(null), bar = useRef<HTMLElement>(null);
  /** The pause already shown, so leaving it does not land on it again. */
  const done = useRef(-1);
  const abort = useRef<AbortController | null>(null);

  const clips = useMemo(() => clipsFor(analysis, parts, front, { findings, measurements }), [analysis, parts, front, findings, measurements]);
  const at = Math.min(n, clips.length - 1), clip = clips[at];
  const ball = analysis.role === 'bowl' ? 'Ball' : 'Shot';

  const draw = useCallback((t?: number) => {
    const v = video.current, c = canvas.current;
    if (!v || !c || !v.videoWidth || !clip) return;
    const part = parts[clip.seg], now = t ?? v.currentTime;
    // The video is fitted inside its element, so the overlay covers the picture and not any black bars.
    const bw = v.clientWidth, bh = v.clientHeight, fit = Math.min(bw / v.videoWidth, bh / v.videoHeight);
    const w = v.videoWidth * fit, h = v.videoHeight * fit, dpr = window.devicePixelRatio || 1;
    const cw = Math.round(w * dpr), ch = Math.round(h * dpr);
    if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
    c.style.width = `${w}px`; c.style.height = `${h}px`;
    c.style.left = `${v.offsetLeft + (bw - w) / 2}px`; c.style.top = `${v.offsetTop + (bh - h) / 2}px`;
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const near = now >= clip.from - 0.05 && now <= clip.to + 0.05;
    if (near) paintScene(ctx, { k: part.k, i: stop ? stop.i : part.k.at((now - part.t0) * part.scale), w, h, s: w / part.k.w, skeleton, stop });
    if (bar.current) bar.current.style.transform = `scaleX(${Math.max(0, Math.min(1, (now - clip.from) / Math.max(0.01, clip.to - clip.from)))})`;
  }, [clip, parts, skeleton, stop]);

  const go = useCallback((t: number) => { const v = video.current; if (v) { v.pause(); v.currentTime = t + 0.001; } }, []);
  const openStop = useCallback((i: number, then: Mode) => {
    if (!clip?.stops[i]) return;
    done.current = i; setStop(clip.stops[i]); setMode(then); go(clip.stops[i].t);
  }, [clip, go]);
  const openClip = useCallback((i: number, then: Mode) => {
    if (!clips[i]) return;
    done.current = -1; setN(i); setStop(null); setMode(then); go(clips[i].from);
  }, [clips, go]);

  // A new analysis, or notes switched on or off: start this ball again.
  useEffect(() => { done.current = -1; setStop(null); setMode('paused'); if (clip) go(clip.from); }, [clips]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setN(0); }, [analysis]);

  // Redraw whenever the picture or the choice of what to show changes.
  useEffect(() => {
    const v = video.current!, redraw = () => draw();
    redraw();
    v.addEventListener('seeked', redraw); v.addEventListener('loadeddata', redraw);
    const ro = new ResizeObserver(redraw); ro.observe(v);
    document.fonts?.ready.then(redraw);
    return () => { v.removeEventListener('seeked', redraw); v.removeEventListener('loadeddata', redraw); ro.disconnect(); };
  }, [draw]);

  // Play until the next pause or the end of the ball, whichever is first.
  useEffect(() => {
    const v = video.current!;
    if (mode !== 'playing' || !clip) return;
    let on = true, id = 0;
    const frames = typeof v.requestVideoFrameCallback === 'function';
    v.playbackRate = rateFor(+speed, parts[clip.seg]);
    const next = () => { id = frames ? v.requestVideoFrameCallback((_, m) => tick(m.mediaTime)) : requestAnimationFrame(() => tick(v.currentTime)); };
    const tick = (t: number) => {
      if (!on) return;
      if (v.seeking) { next(); return; } // still showing the frame we are leaving
      const i = done.current + 1, s = clip.stops[i];
      if (s && t >= s.t - 0.002) { openStop(i, 'reading'); return; }
      if (t >= clip.to - 0.002 || v.ended) {
        if (at + 1 < clips.length) openClip(at + 1, 'playing'); else { v.pause(); setMode('paused'); }
        return;
      }
      draw(t);
      next();
    };
    const ended = () => tick(v.duration);
    v.addEventListener('ended', ended);
    next();
    v.play().catch(() => { if (on) setMode('paused'); });
    return () => {
      on = false; v.removeEventListener('ended', ended); v.pause();
      if (frames) v.cancelVideoFrameCallback(id); else cancelAnimationFrame(id);
    };
  }, [mode, clip, clips, at, speed, parts, draw, openStop, openClip]);

  // Stay on a note long enough to read it, then carry on.
  useEffect(() => {
    if (mode !== 'reading' || !stop) return;
    const id = setTimeout(() => { setStop(null); setMode('playing'); }, stop.hold * 1000);
    return () => clearTimeout(id);
  }, [mode, stop]);

  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => () => { if (saved) URL.revokeObjectURL(saved.href); }, [saved]);

  if (!clip) return <p className="muted">There are no balls or shots to show yet.</p>;

  const toggle = () => {
    if (mode !== 'paused') { setMode('paused'); return; }
    const v = video.current!;
    if (!stop && v.currentTime >= clip.to - 0.03) { openClip(at, 'playing'); return; }
    setStop(null); setMode('playing');
  };
  const note = (by: 1 | -1) => {
    const t = video.current!.currentTime, s = clip.stops;
    const i = stop ? s.indexOf(stop) + by : by > 0 ? s.findIndex((x) => x.t > t) : s.map((x) => x.t < t - 0.01).lastIndexOf(true);
    if (s[i]) openStop(i, 'paused');
  };
  const keys = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const on = e.target as HTMLElement, own = /^(BUTTON|INPUT|A|SELECT)$/.test(on.tagName);
    const k = e.key.toLowerCase();
    if (k === ' ' && own) return; // the focused control takes it
    const act: Record<string, () => void> = { ' ': toggle, arrowright: () => note(1), arrowleft: () => note(-1), n: () => openClip(at + 1, 'paused'), p: () => openClip(at - 1, 'paused') };
    if (act[k]) { e.preventDefault(); act[k](); }
  };

  const save = async (all: boolean) => {
    const what = all ? 'whole session' : `${ball.toLowerCase()} ${clip.rep}`;
    setMode('paused'); setMsg(''); setSaved(null); setSaving({ share: 0, what });
    const ac = abort.current = new AbortController();
    try {
      const out = await saveVideo({
        url, clips: all ? clips : [clip], parts, front, speed: +speed, skeleton, signal: ac.signal,
        name: (c) => `${ball} ${c.rep} of ${clips.length}`, onProgress: (share) => setSaving({ share, what }),
      });
      if (ac.signal.aborted) return;
      const name = `${analysis.role === 'bowl' ? 'bowling' : 'batting'}-${all ? 'session' : what.replace(' ', '-')}-${new Date().toISOString().slice(0, 10)}.${out.ext}`;
      const href = URL.createObjectURL(out.blob);
      setSaved({ href, name });
      setMsg(`Ready: ${(out.blob.size / 1e6).toFixed(1)} MB, no sound. If it did not download by itself, use the link.`);
      const a = document.createElement('a'); a.href = href; a.download = name; a.click();
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) setMsg(e instanceof Error ? e.message : String(e));
    } finally { if (abort.current === ac) { abort.current = null; setSaving(null); } }
  };
  const no = cannotSave();

  return (
    <div className="ann" role="group" aria-label="Annotated video. Space plays and pauses, left and right arrows move between notes, N and P change ball." tabIndex={0} onKeyDown={keys}>
      <div className="ann-stage">
        <video ref={video} src={url} playsInline muted preload="auto" onClick={toggle} />
        <canvas ref={canvas} aria-hidden="true" />
      </div>
      <div className="ann-track">
        <i ref={bar} />
        {clip.stops.map((s, i) => (
          <button key={`${s.t}-${s.notes[0].id}`} type="button" className={s.notes[0].level} aria-current={s === stop} aria-label={`Go to note: ${s.notes.map((x) => x.title).join(', ')}`}
            style={{ left: `${Math.max(0, Math.min(100, ((s.t - clip.from) / Math.max(0.01, clip.to - clip.from)) * 100))}%` }} onClick={() => openStop(i, 'paused')} />
        ))}
      </div>
      <div className="ann-bar">
        <button type="button" className="btn primary ann-play" onClick={toggle}>{mode === 'paused' ? 'Play' : 'Pause'}</button>
        <button type="button" className="btn" disabled={at === 0} onClick={() => openClip(at - 1, 'paused')} aria-label={`Previous ${ball.toLowerCase()}`}>Previous</button>
        <span className="ann-ball">{ball} {at + 1} of {clips.length}</span>
        <button type="button" className="btn" disabled={at >= clips.length - 1} onClick={() => openClip(at + 1, 'paused')} aria-label={`Next ${ball.toLowerCase()}`}>Next</button>
        <Seg label="Speed" value={speed} onChange={setSpeed} options={[['0.125', '⅛'], ['0.25', '¼'], ['0.5', '½'], ['1', 'Full']]} />
      </div>
      <div className="ann-opts">
        <label><input type="checkbox" checked={findings} onChange={(e) => setFindings(e.target.checked)} /> Coaching notes</label>
        <label><input type="checkbox" checked={measurements} onChange={(e) => setMeasurements(e.target.checked)} /> Measurements</label>
        <label><input type="checkbox" checked={skeleton} onChange={(e) => setSkeleton(e.target.checked)} /> Skeleton</label>
      </div>

      {clip.stops.length ? (
        <ul className="ann-notes" aria-label={`Notes for ${ball.toLowerCase()} ${clip.rep}`}>
          {clip.stops.flatMap((s, i) => s.notes.map((x) => (
            <li key={x.id}>
              <button type="button" className={`ann-note ${x.level}${s === stop ? ' on' : ''}`} onClick={() => openStop(i, 'paused')}>
                <span className="ann-note-head"><span className="nets-tag">{LEVEL_WORD[x.level]}</span><b>{x.title}</b><span className="mono">{x.value}</span>{x.rough && <span className="nets-conf low" title={x.why}>Rough</span>}</span>
                <p>{x.detail}</p>
              </button>
            </li>
          )))}
        </ul>
      ) : <p className="muted">{findings || measurements ? `Nothing on this ${ball.toLowerCase()} was clear enough to mark on the video.` : 'Notes are switched off.'}</p>}

      <div className="ann-save">
        {saving ? (
          <div className="ann-bar">
            <span className="nets-progress" role="progressbar" aria-label={`Saving ${saving.what}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(saving.share * 100)}>
              <i style={{ width: `${saving.share * 100}%` }} /><span>Saving {saving.what}: {Math.round(saving.share * 100)}%</span>
            </span>
            <button type="button" className="btn" onClick={() => abort.current?.abort()}>Cancel</button>
          </div>
        ) : (
          <div className="ann-bar">
            <button type="button" className="btn" disabled={!!no} onClick={() => save(false)}>Save this {ball.toLowerCase()}</button>
            {clips.length > 1 && <button type="button" className="btn" disabled={!!no} onClick={() => save(true)}>Save the whole session</button>}
            <span className="muted small">At {speedWords(+speed)}, with the notes shown above. Made on this device; nothing is uploaded.</span>
          </div>
        )}
        <div role="status">{(msg || no) && <div className="notice">{msg || no} {saved && <a className="link" href={saved.href} download={saved.name}>Save {saved.name}</a>}</div>}</div>
      </div>
    </div>
  );
}
