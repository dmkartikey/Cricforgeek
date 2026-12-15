import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { usePageMeta } from '../lib/meta';
import { InfoTip, Panel, Seg } from '../components/ui';
import { analyse } from '../nets/core/analyse';
import { Kin, J, angle } from '../nets/core/kin';
import { hands } from '../nets/core/batting';
import type { Analysis, Confidence, Finding, Metric, RawFrame, RawTrack, Rep, Role, View } from '../nets/core/types';
import { drawFrame, drawSkeleton, drawTrail, fromRaw } from '../nets/draw';
import { MODEL_SIZE, trackVideo, type ModelKind } from '../nets/engine';
import { loadHistory, removeSession, saveSession, type Session } from '../nets/history';
import { canCaptureTab, embedUrl, recordPlayer, youTubeId, ytCommand, ytListen } from '../nets/youtube';

type Src = { url: string; name: string; timeScale: number; fromYouTube?: boolean };
type Result = { a: Analysis; k: Kin; track: RawTrack; start: number; timeScale: number; front: 'L' | 'R'; url: string };

const VIEW_LABEL: Record<View, string> = { side: 'Side-on', front: 'From the front', behind: 'From behind' };
const LEVEL: Record<Finding['level'], string> = { safety: 'Check with a coach', fix: 'Work on', watch: 'Worth a look', good: 'Strength' };
const CONF: Record<Confidence, string> = { high: 'Reliable', medium: 'Fair', low: 'Rough' };
const SHORT: Record<string, string> = { bfc: 'Back foot', ffc: 'Front foot', br: 'Release', ft: 'Finish', stance: 'Stance', trigger: 'Trigger', land: 'Foot down', top: 'Top', swing: 'Swing', finish: 'Finish' };

export default function Nets() {
  usePageMeta('Net analyser');
  const [role, setRole] = useState<Role>('bowl');
  const [hand, setHand] = useState<'auto' | 'R' | 'L'>('auto');
  const [view, setView] = useState<'auto' | View>('auto');
  const [slow, setSlow] = useState<'off' | '120' | '240'>('off');
  const [heightCm, setHeightCm] = useState('');
  const [model, setModel] = useState<ModelKind>('heavy');
  const [tab, setTab] = useState<'file' | 'yt'>('file');
  const [src, setSrc] = useState<Src | null>(null);
  const [ready, setReady] = useState<boolean | null>(null);

  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}nets/ready.json`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { ok: false })).then((j) => setReady(!!j.ok)).catch(() => setReady(false));
  }, []);
  useEffect(() => () => { if (src?.url.startsWith('blob:')) URL.revokeObjectURL(src.url); }, [src]);
  useEffect(() => { if (role === 'bat' && hand === 'auto') setHand('R'); }, [role, hand]);

  const heightM = useMemo(() => { const v = parseFloat(heightCm); return v >= 120 && v <= 230 ? v / 100 : undefined; }, [heightCm]);

  return (
    <>
      <section className="phead fade-in">
        <div className="stack">
          <div className="eyebrow">Coaching</div>
          <h1>Net analyser</h1>
          <p className="lede">Film a net session or paste a YouTube link. The analyser tracks 33 points on the body in every frame, finds each delivery or shot, measures the positions coaches and biomechanists look at, and explains what they mean, with drills.</p>
          <p className="nets-private"><b>Your video stays on your device.</b> The pose model runs in this browser; nothing is uploaded.</p>
        </div>
      </section>

      {ready === false && <div className="notice">The analyser's model files are not available on the site right now. Please try again later.</div>}

      <div className="grid wide-l">
        <Panel title="1. What are we looking at?">
          <div className="nets-form">
            <Field label="Player">
              <Seg label="Player" value={role} onChange={(v) => { setRole(v); setHand(v === 'bowl' ? 'auto' : 'R'); }} options={[['bowl', 'Bowler'], ['bat', 'Batter']]} />
            </Field>
            <Field label={role === 'bowl' ? 'Bowling arm' : 'Bats'}>
              <Seg label={role === 'bowl' ? 'Bowling arm' : 'Batting hand'} value={hand} onChange={setHand}
                options={role === 'bowl' ? [['auto', 'Work it out'], ['R', 'Right arm'], ['L', 'Left arm']] : [['R', 'Right-handed'], ['L', 'Left-handed']]} />
            </Field>
            <Field label="Camera" tip="Side-on: square to the pitch, level with the crease. From the front: looking down the pitch at the player's face. From behind: looking down the pitch at the player's back.">
              <Seg label="Camera angle" value={view} onChange={setView} options={[['auto', 'Work it out'], ['side', 'Side-on'], ['front', 'Front'], ['behind', 'Behind']]} />
            </Field>
            <Field label="Filmed in" tip="Phones store slow motion so it plays back slowly. Say how it was filmed so timings and speeds come out in real time.">
              <Seg label="Frame rate" value={slow} onChange={setSlow} options={[['off', 'Normal speed'], ['120', 'Slow-mo 120 fps'], ['240', 'Slow-mo 240 fps']]} />
            </Field>
            <Field label="Height (optional)" tip="With the player's height the analyser can give lengths in metres and speeds in km/h. Without it, lengths are a share of height.">
              <span className="row"><input className="nets-input" type="number" inputMode="numeric" min={120} max={230} placeholder="cm" value={heightCm} onChange={(e) => setHeightCm(e.target.value)} aria-label="Player height in centimetres" /><span className="muted">cm</span></span>
            </Field>
            <Field label="Accuracy" tip="The most accurate model is a 30 MB download the first time, then it is cached. The faster one suits older phones.">
              <Seg label="Model" value={model} onChange={setModel} options={[['heavy', `Most accurate (${MODEL_SIZE.heavy})`], ['full', `Faster (${MODEL_SIZE.full})`]]} />
            </Field>
          </div>
        </Panel>
        <FilmingGuide role={role} />
      </div>

      <Panel title="2. Add the video" tools={<Seg label="Source" value={tab} onChange={setTab} options={[['file', 'Upload or record'], ['yt', 'YouTube link']]} />}>
        {tab === 'file'
          ? <FilePick onPick={(f) => setSrc({ url: URL.createObjectURL(f), name: f.name, timeScale: 1 })} />
          : <YouTubeCapture onClip={(blob, rate, title) => { setSrc({ url: URL.createObjectURL(blob), name: title, timeScale: rate, fromYouTube: true }); setTab('file'); }} />}
      </Panel>

      {src && ready !== false && (
        <Stage key={src.url} src={src} role={role} hand={hand === 'auto' ? undefined : hand} view={view === 'auto' ? undefined : view}
          captureFps={slow === 'off' ? undefined : +slow} heightM={heightM} model={model} />
      )}

      <History role={role} />
      <Method role={role} />
    </>
  );
}

function Field({ label, tip, children }: { label: string; tip?: string; children: ReactNode }) {
  return (
    <div className="nets-field">
      <span className="nets-label">{label}{tip && <InfoTip text={tip} label={`About ${label.toLowerCase()}`} />}</span>
      {children}
    </div>
  );
}

function FilePick({ onPick }: { onPick: (f: File) => void }) {
  const [drag, setDrag] = useState(false);
  return (
    <label className={`nets-drop${drag ? ' on' : ''}`}
      onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
      onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files[0]; if (f?.type.startsWith('video/')) onPick(f); }}>
      <input type="file" accept="video/*" onChange={(e) => { const f = e.target.files?.[0]; if (f) onPick(f); e.target.value = ''; }} />
      <b>Choose a video, or drop one here</b>
      <span className="muted">On a phone this also offers the camera. MP4, MOV or WebM. Trim to one or a few deliveries or shots for the quickest analysis.</span>
    </label>
  );
}

function YouTubeCapture({ onClip }: { onClip: (b: Blob, rate: number, title: string) => void }) {
  const [url, setUrl] = useState('');
  const parsed = useMemo(() => youTubeId(url), [url]);
  const [rate, setRate] = useState(0.25);
  const [rec, setRec] = useState<Awaited<ReturnType<typeof recordPlayer>> | null>(null);
  const [err, setErr] = useState('');
  const [secs, setSecs] = useState(0);
  const frame = useRef<HTMLIFrameElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const can = canCaptureTab();

  useEffect(() => {
    if (!frame.current || !parsed) return;
    return ytListen(frame.current, () => {});
  }, [parsed]);
  useEffect(() => { ytCommand(frame.current, 'setPlaybackRate', [rate]); }, [rate, parsed]);
  useEffect(() => {
    if (!rec) return;
    const t0 = Date.now();
    const id = setInterval(() => setSecs((Date.now() - t0) / 1000), 250);
    return () => clearInterval(id);
  }, [rec]);

  const start = async () => {
    setErr('');
    try {
      ytCommand(frame.current, 'pauseVideo');
      ytCommand(frame.current, 'setPlaybackRate', [rate]);
      const r = await recordPlayer(box.current!);
      setRec(r); setSecs(0);
      ytCommand(frame.current, 'playVideo');
    } catch (e) {
      setErr(e instanceof DOMException && e.name === 'NotAllowedError' ? 'Screen sharing was not allowed, so nothing was recorded.' : 'This browser could not record the player. Try Chrome or Edge on a computer.');
    }
  };
  const stop = async () => {
    if (!rec) return;
    ytCommand(frame.current, 'pauseVideo');
    const blob = await rec.stop();
    setRec(null);
    onClip(blob, rate, `YouTube ${parsed?.id}`);
  };

  return (
    <div className="stack">
      <label className="nets-field">
        <span className="nets-label">YouTube link</span>
        <input className="nets-input wide" type="url" placeholder="https://www.youtube.com/watch?v=…" value={url} onChange={(e) => setUrl(e.target.value)} />
      </label>
      {url && !parsed && <div className="notice">That does not look like a YouTube video link.</div>}
      {!can && <div className="notice">Analysing a YouTube clip needs screen recording, which this browser does not offer. Use Chrome, Edge or Firefox on a computer, or upload your own copy of the video.</div>}
      {parsed && (
        <>
          <div className="nets-yt" ref={box}>
            <iframe ref={frame} src={embedUrl(parsed.id, parsed.start)} title="YouTube player" allow="autoplay; encrypted-media; picture-in-picture" referrerPolicy="strict-origin-when-cross-origin" />
          </div>
          <ol className="nets-steps">
            <li>Find the moment just before the run-up or the stance, and pause there. Set the quality to the highest available (gear icon).</li>
            <li>Press <b>Record clip</b> and share <b>this tab</b> when the browser asks. The clip plays at {rate}× speed, so every frame is captured.</li>
            <li>Press <b>Stop</b> after the follow-through or the finish. The recording stays on your device.</li>
          </ol>
          <div className="row">
            <Seg label="Playback speed while recording" value={String(rate) as '0.25' | '0.5' | '1'} onChange={(v) => setRate(+v)} options={[['0.25', '0.25× (best)'], ['0.5', '0.5×'], ['1', '1×']]} />
            {!rec ? <button type="button" className="btn primary" disabled={!can} onClick={start}>Record clip</button>
              : <button type="button" className="btn primary" onClick={stop}>Stop ({secs.toFixed(0)} s)</button>}
            {rec && <button type="button" className="btn" onClick={() => { rec.cancel(); setRec(null); }}>Cancel</button>}
          </div>
          <p className="muted small">Only analyse clips you have the right to use. Nothing is downloaded from YouTube: the player is recorded from your screen, like a screen recording, and kept in this tab.</p>
        </>
      )}
      {err && <div className="notice">{err}</div>}
    </div>
  );
}

/** Chrome's own WebM recordings have no duration until the end is read; this finds it. */
async function settleDuration(v: HTMLVideoElement) {
  if (Number.isFinite(v.duration)) return;
  await new Promise<void>((r) => {
    const done = () => { v.removeEventListener('durationchange', check); r(); };
    const check = () => { if (Number.isFinite(v.duration)) { v.currentTime = 0; done(); } };
    v.addEventListener('durationchange', check);
    v.currentTime = 1e7;
    setTimeout(done, 3000);
  });
}

function Stage({ src, role, hand, view, captureFps, heightM, model }: {
  src: Src; role: Role; hand?: 'R' | 'L'; view?: View; captureFps?: number; heightM?: number; model: ModelKind;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [dur, setDur] = useState(0);
  const [range, setRange] = useState<[number, number]>([0, 0]);
  const [pick, setPick] = useState<{ x: number; y: number; t: number } | null>(null);
  const [picking, setPicking] = useState(false);
  const [phase, setPhase] = useState<'idle' | 'model' | 'track' | 'done' | 'error'>('idle');
  const [progress, setProgress] = useState(0);
  const [err, setErr] = useState('');
  const [res, setRes] = useState<Result | null>(null);
  const [overlay, setOverlay] = useState(true);
  const abort = useRef<AbortController | null>(null);
  const live = useRef<RawFrame | null>(null);

  useEffect(() => {
    const v = video.current!;
    const onMeta = async () => {
      await settleDuration(v);
      const d = Number.isFinite(v.duration) ? v.duration : 0;
      setDur(d); setRange([0, d]);
    };
    v.addEventListener('loadedmetadata', onMeta);
    return () => v.removeEventListener('loadedmetadata', onMeta);
  }, []);

  // Keep the overlay canvas the size of the picture and redraw it on every frame shown.
  const draw = useCallback(() => {
    const v = video.current, c = canvas.current;
    if (!v || !c || !v.videoWidth) return;
    const r = v.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const fit = Math.min(r.width / v.videoWidth, r.height / v.videoHeight);
    const w = v.videoWidth * fit, h = v.videoHeight * fit;
    c.style.width = `${w}px`; c.style.height = `${h}px`;
    c.style.left = `${(r.width - w) / 2}px`; c.style.top = `${(r.height - h) / 2}px`;
    c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (!overlay) return;
    if (phase === 'track' && live.current) { const p = fromRaw(live.current); if (p) drawSkeleton(ctx, p, fit); return; }
    if (!res) {
      if (pick) { ctx.strokeStyle = '#FFF176'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(pick.x * w, pick.y * h, 14, 0, Math.PI * 2); ctx.stroke(); }
      return;
    }
    const t = (v.currentTime - res.start) * res.timeScale;
    if (t < -0.05 || t > res.k.t[res.k.n - 1] + 0.05) return;
    const i = res.k.at(t);
    if (!res.k.found[i]) return;
    drawTrail(ctx, res.k, i, fit, role === 'bowl' ? [J(res.a.hand).wr] : [J('L').wr, J('R').wr]);
    drawFrame(ctx, res.k, i, fit, role, res.front);
  }, [overlay, res, phase, pick, role]);

  useEffect(() => {
    const v = video.current!;
    let id = 0, on = true;
    const loop = () => { if (!on) return; draw(); id = 'requestVideoFrameCallback' in v ? v.requestVideoFrameCallback(loop) : requestAnimationFrame(loop); };
    loop();
    const redraw = () => draw();
    v.addEventListener('seeked', redraw); window.addEventListener('resize', redraw);
    return () => {
      on = false;
      if ('cancelVideoFrameCallback' in v) v.cancelVideoFrameCallback(id); else cancelAnimationFrame(id);
      v.removeEventListener('seeked', redraw); window.removeEventListener('resize', redraw);
    };
  }, [draw]);

  const run = async () => {
    const v = video.current!;
    setErr(''); setRes(null); setProgress(0); setPhase('model');
    abort.current = new AbortController();
    try {
      const [a, b] = range[1] > range[0] ? range : [0, dur];
      setPhase('track');
      const track = await trackVideo(v, {
        start: a, end: b, timeScale: src.timeScale, captureFps, model, pick: pick ?? undefined, signal: abort.current.signal,
        onProgress: (f, fr) => { setProgress(Math.max(0, Math.min(1, f))); live.current = fr; },
      });
      live.current = null;
      if (track.frames.length < 10) throw new Error('The clip is too short to analyse.');
      const { analysis, kin } = analyse(track, { role, hand, view, heightM });
      const front = analysis.hand === 'R' ? 'L' : 'R'; // front side is the non-bowling side, or the batter's leading side
      setRes({ a: analysis, k: kin, track, start: track.video?.t0 ?? a, timeScale: track.video?.scale ?? src.timeScale, front, url: src.url });
      setPhase('done');
      v.pause();
      v.currentTime = a;
    } catch (e) {
      live.current = null;
      if (e instanceof DOMException && e.name === 'AbortError') { setPhase('idle'); return; }
      setErr(e instanceof Error ? e.message : String(e));
      setPhase('error');
    }
  };

  // Development only (removed from the built site): feed a simulated pose track in, to check the report.
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    (window as any).__netsInject = (t: { fps: number; w: number; h: number; frames: { t: number; img: number[] | null; world: number[] | null }[] }) => {
      const track: RawTrack = { ...t, dropped: 0, frames: t.frames.map((f) => ({ t: f.t, img: f.img && Float32Array.from(f.img), world: f.world && Float32Array.from(f.world) })), video: { t0: 0, scale: 1 } };
      const { analysis, kin } = analyse(track, { role, hand, view, heightM });
      setRes({ a: analysis, k: kin, track, start: 0, timeScale: 1, front: analysis.hand === 'R' ? 'L' : 'R', url: src.url });
      setPhase('done');
    };
  }, [role, hand, view, heightM, src.url]);

  // Seconds of video for a real time in the analysis.
  const toVideo = (t: number) => (res ? res.start + t / res.timeScale : 0);
  const seek = (t: number) => {
    const v = video.current!;
    v.pause();
    v.currentTime = toVideo(t);
    v.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const onPick = (e: React.MouseEvent) => {
    if (!picking) return;
    const r = canvas.current!.getBoundingClientRect();
    setPick({ x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height, t: video.current!.currentTime });
    setPicking(false);
  };

  return (
    <>
      <Panel title="3. Trim and analyse" sub={src.fromYouTube ? 'Recorded from YouTube on this device.' : src.name}>
        <div className={`nets-stage${picking ? ' picking' : ''}`} onClick={onPick}>
          <video ref={video} src={src.url} controls={!picking && phase !== 'track'} playsInline preload="auto" muted />
          <canvas ref={canvas} aria-hidden="true" />
        </div>
        <div className="nets-trim">
          <span className="row">
            <button type="button" className="btn" onClick={() => setRange(([, b]) => [Math.min(video.current!.currentTime, b), b])}>Start here</button>
            <button type="button" className="btn" onClick={() => setRange(([a]) => [a, Math.max(video.current!.currentTime, a)])}>End here</button>
            <span className="mono muted">{range[0].toFixed(2)}–{range[1].toFixed(2)} s of {dur.toFixed(2)} s</span>
            <button type="button" className="btn" aria-pressed={picking} onClick={() => setPicking((p) => !p)} title="If more than one person is in the picture">{pick ? 'Player marked' : 'Mark the player'}</button>
            <label className="row small"><input type="checkbox" checked={overlay} onChange={(e) => setOverlay(e.target.checked)} /> Skeleton</label>
          </span>
          {picking && <p className="muted small">Pause on a frame where the player is clear, then tap them.</p>}
          <span className="row">
            {phase !== 'track' && phase !== 'model'
              ? <button type="button" className="btn primary" onClick={run} disabled={!dur}>{res ? 'Analyse again' : 'Analyse'}</button>
              : <button type="button" className="btn" onClick={() => abort.current?.abort()}>Stop</button>}
            {(phase === 'track' || phase === 'model') && (
              <span className="nets-progress" role="progressbar" aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="Analysis progress">
                <i style={{ width: `${progress * 100}%` }} /><span>{phase === 'model' || progress === 0 ? 'Loading the pose model…' : `Reading frames ${Math.round(progress * 100)}%`}</span>
              </span>
            )}
          </span>
        </div>
        {err && <div className="notice">{err}</div>}
      </Panel>
      {res && <Report res={res} seek={seek} />}
    </>
  );
}

function Report({ res, seek }: { res: Result; seek: (t: number) => void }) {
  const { a } = res;
  const [repN, setRepN] = useState(1);
  const [saved, setSaved] = useState(false);
  const rep = a.reps.find((r) => r.n === repN) ?? a.reps[0];
  const q = a.quality;
  const what = a.role === 'bowl' ? (a.reps.length === 1 ? 'delivery' : 'deliveries') : a.reps.length === 1 ? 'shot' : 'shots';

  const download = () => {
    const blob = new Blob([JSON.stringify({ tool: 'cricforgeek net analyser', made: new Date().toISOString(), analysis: a }, null, 2)], { type: 'application/json' });
    const u = URL.createObjectURL(blob);
    const el = document.createElement('a');
    el.href = u; el.download = `net-analysis-${new Date().toISOString().slice(0, 10)}.json`; el.click();
    setTimeout(() => URL.revokeObjectURL(u), 1000);
  };

  return (
    <>
      <Panel title="4. Report" sub={a.reps.length ? `${a.reps.length} ${what} · ${VIEW_LABEL[a.view]}${a.viewAuto ? ' (worked out)' : ''} · ${a.role === 'bowl' ? (a.hand === 'R' ? 'right-arm' : 'left-arm') : a.hand === 'R' ? 'right-handed' : 'left-handed'} · ${Math.round(q.fps)} frames a second` : `Nothing to measure yet · ${Math.round(q.fps)} frames a second`}
        right={<span className="row"><button type="button" className="btn" disabled={saved || !a.reps.length} onClick={() => { saveSession(a, `${a.role === 'bowl' ? 'Bowling' : 'Batting'} ${new Date().toLocaleDateString('en-GB')}`); setSaved(true); window.dispatchEvent(new Event('nets-history')); }}>{saved ? 'Saved' : 'Save to my progress'}</button>
          <button type="button" className="btn" disabled={!a.reps.length} onClick={download}>Download</button><button type="button" className="btn" onClick={() => window.print()}>Print</button></span>}>
        <div className={`nets-quality ${q.grade}`}>
          <b>Clip quality: {CONF[q.grade]}</b>
          <span className="muted"> · player found in {Math.round(q.found * 100)}% of frames · joints {q.vis >= 0.7 ? 'clear' : q.vis >= 0.5 ? 'partly clear' : 'often hidden'}{Number.isFinite(q.size) ? (q.size > 1 ? ' · player is bigger than the frame' : ` · player fills ${Math.round(q.size * 100)}% of the frame height`) : ''}</span>
          {q.issues.length > 0 && <ul>{q.issues.map((s) => <li key={s}>{s}</li>)}</ul>}
        </div>
        {a.findings.length > 0 && (
          <div className="nets-findings">
            {a.findings.map((f) => (
              <div key={f.id} className={`nets-finding ${f.level}`}>
                <div className="nets-finding-head"><span className="nets-tag">{LEVEL[f.level]}</span><b>{f.title}</b>
                  {f.at != null && <button type="button" className="link-btn" onClick={() => seek(f.at!)}>Show me</button>}</div>
                <p>{f.detail}</p>
                {f.drill && <p className="nets-drill"><b>Drill:</b> {f.drill}</p>}
              </div>
            ))}
          </div>
        )}
        {a.findings.length === 0 && a.reps.length > 0 && <p className="muted">No clear strengths or faults stood out in this clip. The measurements are below.</p>}
      </Panel>

      {rep && (
        <Panel title={a.role === 'bowl' ? 'Delivery breakdown' : 'Shot breakdown'} sub={rep.kind ? `${rep.kind}${a.role === 'bat' ? ' shot' : ''}` : undefined}
          tools={a.reps.length > 1 ? <Seg label={a.role === 'bowl' ? 'Delivery' : 'Shot'} value={String(rep.n)} onChange={(v) => setRepN(+v)} options={a.reps.map((r) => [String(r.n), `${a.role === 'bowl' ? 'Ball' : 'Shot'} ${r.n}`])} /> : undefined}>
          <Moments rep={rep} res={res} seek={seek} />
          <Metrics rep={rep} seek={seek} />
          <Trace rep={rep} res={res} />
        </Panel>
      )}

      {a.consistency.length > 0 && (
        <Panel title="Consistency across the clip" sub={`How much each measurement changed from one ${a.role === 'bowl' ? 'ball' : 'shot'} to the next. Repeatable technique is one of the clearest marks of a good player.`}>
          <table className="tbl nets-tbl">
            <thead><tr><th className="l">Measurement</th><th>Average</th><th>Spread (±1 SD)</th><th>Reps</th></tr></thead>
            <tbody>{a.consistency.map((c) => <tr key={c.key}><td className="l">{c.label}</td><td className="mono">{fmtVal(c.key, c.mean, a.heightM)}</td><td className="mono">{Number.isFinite(c.sd) ? `±${fmtVal(c.key, c.sd, a.heightM, true)}` : '–'}</td><td className="mono">{c.n}</td></tr>)}</tbody>
          </table>
        </Panel>
      )}
    </>
  );
}

/** A plain number for the consistency table, with the unit the metric uses. */
function fmtVal(key: string, v: number, hm?: number, spread = false): string {
  if (!Number.isFinite(v)) return '–';
  if (['stride', 'releaseH', 'footLine', 'headFall', 'base', 'headKnee', 'headFlow', 'headFoot'].includes(key)) return hm ? `${(v * hm * 100).toFixed(0)} cm` : `${(v * 100).toFixed(spread ? 1 : 0)}% ht`;
  if (key === 'runup') return hm ? `${(v * hm * 3.6).toFixed(1)} km/h` : `${v.toFixed(2)} ht/s`;
  if (key === 'handSpeed') return hm ? `${(v * hm).toFixed(1)} m/s` : `${v.toFixed(2)} ht/s`;
  if (['ffcToBr', 'setSync', 'trigToSwing'].includes(key)) return `${Math.round(v)} ms`;
  if (key === 'frontArm' || key === 'backlift' || key === 'finish') return v.toFixed(2);
  return `${v.toFixed(spread ? 1 : 0)}°`;
}

function Moments({ rep, res, seek }: { rep: Rep; res: Result; seek: (t: number) => void }) {
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  useEffect(() => {
    // Draw a still for each key moment from a second, hidden copy of the video.
    let live = true;
    const v = document.createElement('video');
    v.muted = true; v.preload = 'auto'; v.src = res.url;
    const c = document.createElement('canvas');
    (async () => {
      await new Promise((r) => v.addEventListener('loadeddata', r, { once: true }));
      const out: Record<string, string> = {};
      for (const e of rep.events) {
        if (!live) return;
        v.currentTime = res.start + e.t / res.timeScale;
        await new Promise((r) => v.addEventListener('seeked', r, { once: true }));
        const s = Math.min(1, 360 / v.videoHeight);
        c.width = Math.round(v.videoWidth * s); c.height = Math.round(v.videoHeight * s);
        const ctx = c.getContext('2d')!;
        ctx.drawImage(v, 0, 0, c.width, c.height);
        drawFrame(ctx, res.k, e.i, s, res.a.role, res.front);
        out[e.key] = c.toDataURL('image/jpeg', 0.82);
        setThumbs({ ...out });
      }
    })().catch(() => {});
    return () => { live = false; v.removeAttribute('src'); v.load(); };
  }, [rep, res]);
  return (
    <ul className="nets-moments" aria-label="Key moments">
      {rep.events.map((e) => (
        <li key={e.key}>
          <button type="button" className="nets-moment" onClick={() => seek(e.t)}>
            {thumbs[e.key] ? <img src={thumbs[e.key]} alt="" /> : <span className="nets-thumb-wait" />}
            <b>{e.label}</b><span className="mono muted">{(e.t * 1000).toFixed(0)} ms</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Band({ m }: { m: Metric }) {
  if (!m.band) return null;
  const { lo, hi } = m.band;
  const span = hi - lo;
  const min = lo - span * 0.75, max = hi + span * 0.75;
  const pos = (x: number) => `${Math.max(0, Math.min(100, ((x - min) / (max - min)) * 100))}%`;
  return (
    <span className="nets-band" title={`${m.band.label}: ${lo}–${hi}`}>
      <i className="zone" style={{ left: pos(lo), width: `calc(${pos(hi)} - ${pos(lo)})` }} />
      <i className="dot" style={{ left: pos(m.value) }} />
      <small>{m.band.label}</small>
    </span>
  );
}

function Metrics({ rep, seek }: { rep: Rep; seek: (t: number) => void }) {
  if (!rep.metrics.length) return <p className="muted">No measurements could be read for this one. See the clip quality notes above.</p>;
  return (
    <table className="tbl nets-tbl">
      <thead><tr><th className="l">Measurement</th><th>Value</th><th className="l">Range</th><th>Confidence</th><th /></tr></thead>
      <tbody>
        {rep.metrics.map((m) => (
          <tr key={m.key}>
            <td className="l">{m.label} <InfoTip text={m.help} label={`About ${m.label.toLowerCase()}`} /></td>
            <td className="mono nets-val">{m.text}</td>
            <td className="l"><Band m={m} /></td>
            <td><span className={`nets-conf ${m.conf}`} title={m.confWhy}>{CONF[m.conf]}</span></td>
            <td>{m.at != null && <button type="button" className="link-btn" onClick={() => seek(m.at!)}>Frame</button>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The one curve that tells the story of the action: front knee for bowlers, hand speed for batters. */
function Trace({ rep, res }: { rep: Rep; res: Result }) {
  const { k, a } = res;
  const first = rep.events[0], last = rep.events[rep.events.length - 1];
  const from = k.at(first.t - (a.role === 'bowl' ? 0.3 : 0.2)), to = k.at(last.t);
  const data = useMemo(() => {
    const f = J(res.front);
    if (a.role === 'bowl') return Array.from({ length: to - from + 1 }, (_, n) => angle(k, f.hip, f.knee, f.ank, from + n));
    const h = hands(k);
    return Array.from({ length: to - from + 1 }, (_, n) => h.sp[from + n] * (a.heightM ?? 1));
  }, [k, from, to, a.role, a.heightM, res.front]);
  const W = 640, H = 170, P = 30;
  const fin = data.filter(Number.isFinite);
  if (fin.length < 3) return null;
  const lo = Math.min(...fin), hi = Math.max(...fin);
  const x = (n: number) => P + ((W - P - 8) * n) / Math.max(1, data.length - 1);
  const y = (v: number) => H - 22 - ((H - 34) * (v - lo)) / Math.max(1e-6, hi - lo);
  let d = '';
  data.forEach((v, n) => { if (Number.isFinite(v)) d += `${d && Number.isFinite(data[n - 1]) ? 'L' : 'M'}${x(n).toFixed(1)},${y(v).toFixed(1)}`; });
  const unit = a.role === 'bowl' ? '°' : a.heightM ? ' m/s' : ' ht/s';
  return (
    <figure className="nets-trace">
      <figcaption>{a.role === 'bowl' ? 'Front knee angle through the delivery (180° = straight)' : 'Hand speed through the shot'}</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={a.role === 'bowl' ? 'Front knee angle over time' : 'Hand speed over time'}>
        <text x={4} y={y(hi) + 4} className="ax">{Math.round(hi)}{unit}</text>
        <text x={4} y={y(lo) + 4} className="ax">{Math.round(lo)}{unit}</text>
        {rep.events.map((e, n) => (
          <g key={e.key}>
            <line x1={x(e.i - from)} x2={x(e.i - from)} y1={6} y2={H - 20} className="ev" />
            <text x={x(e.i - from)} y={H - 6} className="ax" textAnchor={n === rep.events.length - 1 ? 'end' : 'middle'}>{SHORT[e.key] ?? e.label}</text>
          </g>
        ))}
        <path d={d} className="ln" />
      </svg>
    </figure>
  );
}

function History({ role }: { role: Role }) {
  const [list, setList] = useState<Session[]>(() => loadHistory());
  useEffect(() => { const on = () => setList(loadHistory()); window.addEventListener('nets-history', on); return () => window.removeEventListener('nets-history', on); }, []);
  const mine = list.filter((s) => s.role === role);
  if (!mine.length) return null;
  const keys = [...new Set(mine.flatMap((s) => Object.keys(s.m)))].slice(0, 7);
  return (
    <Panel title="My progress" sub="Saved in this browser only. Compare clips filmed from the same angle.">
      <div className="tbl-wrap" role="region" aria-label="My progress" tabIndex={0}>
        <table className="tbl nets-tbl">
          <thead><tr><th className="l">Date</th><th>Camera</th>{keys.map((k) => <th key={k}>{mine.find((s) => s.m[k])?.m[k].l}</th>)}<th /></tr></thead>
          <tbody>{mine.map((s) => (
            <tr key={s.id}><td className="l">{new Date(s.at).toLocaleDateString('en-GB')}</td><td>{VIEW_LABEL[s.view]}</td>
              {keys.map((k) => <td key={k} className="mono">{s.m[k]?.t ?? '–'}</td>)}
              <td><button type="button" className="link-btn" onClick={() => { removeSession(s.id); setList(loadHistory()); }}>Remove</button></td></tr>
          ))}</tbody>
        </table>
      </div>
    </Panel>
  );
}

function FilmingGuide({ role }: { role: Role }) {
  return (
    <Panel title="How to film it" sub="Good footage matters more than anything else for accurate numbers.">
      <ul className="nets-guide">
        {role === 'bowl' ? <>
          <li><b>Side-on</b>, level with the bowling crease and square to the pitch, 8–12 m away at waist height. Gives front knee, stride, trunk drive, release height, run-up speed and timings.</li>
          <li><b>From behind</b>, on the line of the run-up behind the bowler, at chest height. Gives the action type and mixed-action check, side bend, front-foot line and head position.</li>
        </> : <>
          <li><b>Side-on</b>, square of the wicket (point, cover or square leg), level with the batting crease, 6–10 m away. Gives head over the knee, stride, front knee, backlift timing and balance.</li>
          <li><b>From the front</b>, beside the bowler at the far end, at chest height. Gives eye line, head over the line of the ball and body lean.</li>
        </>}
        <li>Use a <b>tripod</b> or prop the phone up: the camera must not move or zoom.</li>
        <li>Film in <b>slow motion</b> (120 or 240 frames a second) if your phone can. At normal speed, timings can be out by a few hundredths of a second.</li>
        <li>Whole body in frame from {role === 'bowl' ? 'the last few strides to the follow-through' : 'stance to finish'}, in good light, with nobody walking in front.</li>
        <li>Fitted clothing helps the model find the joints. Baggy tracksuits and pads hide knees.</li>
      </ul>
    </Panel>
  );
}

function Method({ role }: { role: Role }) {
  return (
    <details className="panel nets-method">
      <summary><b>How it works, and its limits</b></summary>
      <div className="prose">
        <p>The video is read frame by frame in your browser by Google's MediaPipe Pose Landmarker (the BlazePose GHUM model), which places 33 points on the body in each frame. Short gaps are filled, and each joint is smoothed with a zero-lag Butterworth filter, the standard filter in sports biomechanics, with a cutoff to suit how fast that joint moves. Distances are read against the player's own height in the picture, so they work at any zoom.</p>
        <p>{role === 'bowl'
          ? 'Each delivery is found from the bowling hand\'s speed. Release is the top of the arm\'s circle; front- and back-foot landings are where each foot stops in the picture and settles on the ground. The front-knee groups follow Portus and colleagues (2004). The mixed-action check uses the shoulder counter-rotation and hip–shoulder lines described by Elliott and colleagues, with the usual guide of about 30°.'
          : 'Each shot is found from the speed of the hands. The stance is the stillest moment before it, the trigger is the first clear foot movement, the stride foot lands when it stops, the top of the backlift is the highest point of the hands, and the swing peak is the fastest point of the hands, close to contact.'}</p>
        <p><b>Limits.</b> One ordinary camera sees a flat picture, so angles are true only for movement across the picture; that is why each measurement says which camera angle it needs and how much to trust it. Shoulder and hip alignment use the model's 3D estimate and are a guide, not a laboratory measurement. The model sees the body, not the bat or the ball, so there is no ball speed, line or length, and bat speed is shown as hand speed. Elbow straightening (the 15° law) cannot be judged from phone video at all and is not attempted. Timings are as precise as the frame rate allows.</p>
        <p>These numbers are a way to see your own technique and track it over time. They are not a diagnosis; if anything here worries you, especially the back-injury checks, talk to a qualified coach or physio.</p>
      </div>
    </details>
  );
}
