// YouTube clips. A web page is not allowed to read the pixels of a YouTube player, and downloading from
// YouTube is against its terms, so the analyser records the player from the screen instead: the browser asks
// the user to share this tab, the recording is cropped to the player, and it never leaves the device.
// The player is driven with YouTube's documented postMessage commands, so no YouTube script runs on this site.

export function youTubeId(url: string): { id: string; start: number } | null {
  let u: URL;
  try { u = new URL(url.trim()); } catch { return null; }
  const host = u.hostname.replace(/^www\.|^m\./, '');
  let id = '';
  if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com' || host === 'music.youtube.com') {
    if (u.pathname === '/watch') id = u.searchParams.get('v') ?? '';
    else { const m = u.pathname.match(/^\/(?:embed|shorts|live|v)\/([^/?#]+)/); if (m) id = m[1]; }
  }
  if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return null;
  const t = u.searchParams.get('t') ?? u.searchParams.get('start') ?? '';
  const m = t.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/);
  const start = m ? (+(m[1] ?? 0)) * 3600 + (+(m[2] ?? 0)) * 60 + (+(m[3] ?? 0)) : 0;
  return { id, start };
}

export const embedUrl = (id: string, start: number) =>
  `https://www.youtube-nocookie.com/embed/${id}?enablejsapi=1&playsinline=1&rel=0&modestbranding=1&start=${Math.floor(start)}&origin=${encodeURIComponent(location.origin)}`;

export function ytCommand(frame: HTMLIFrameElement | null, func: string, args: unknown[] = []) {
  frame?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args }), 'https://www.youtube-nocookie.com');
}

/** Ask the player to report its state, then listen for its updates. Returns a stop function. */
export function ytListen(frame: HTMLIFrameElement, on: (info: { playbackRate?: number; currentTime?: number; playerState?: number }) => void) {
  const handler = (e: MessageEvent) => {
    if (e.origin !== 'https://www.youtube-nocookie.com' || e.source !== frame.contentWindow) return;
    try {
      const d = typeof e.data === 'string' ? JSON.parse(e.data) : e.data;
      if (d?.event === 'infoDelivery' || d?.event === 'onStateChange' || d?.event === 'onPlaybackRateChange') {
        on(d.event === 'onStateChange' ? { playerState: d.info } : d.event === 'onPlaybackRateChange' ? { playbackRate: d.info } : d.info ?? {});
      }
    } catch { /* not the player's message */ }
  };
  window.addEventListener('message', handler);
  const hello = () => frame.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: 'nets', channel: 'widget' }), 'https://www.youtube-nocookie.com');
  frame.addEventListener('load', hello);
  hello();
  return () => { window.removeEventListener('message', handler); frame.removeEventListener('load', hello); };
}

export const canCaptureTab = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getDisplayMedia;

type Recording = { stop: () => Promise<Blob>; cancel: () => void; cropped: boolean };

/**
 * Start recording the YouTube player. The user is asked which tab to share; this one is offered first.
 * Where the browser supports Region Capture the stream is cropped to the player itself; elsewhere each frame
 * is cropped on a canvas using the player's position on the page (so the page must not scroll meanwhile).
 */
export async function recordPlayer(target: HTMLElement): Promise<Recording> {
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { frameRate: { ideal: 60 }, displaySurface: 'browser' } as MediaTrackConstraints,
    audio: false,
    // Chrome and Edge: offer this tab first, and include it in the list.
    ...({ preferCurrentTab: true, selfBrowserSurface: 'include' } as object),
  } as DisplayMediaStreamOptions);
  const track = stream.getVideoTracks()[0];
  let out: MediaStream = stream;
  let cropped = false;
  let stopCanvas = () => {};
  const CT = (window as any).CropTarget;
  if (CT?.fromElement && typeof (track as any).cropTo === 'function') {
    try { await (track as any).cropTo(await CT.fromElement(target)); cropped = true; } catch { /* fall back below */ }
  }
  if (!cropped) {
    // Canvas crop: map the player's box on the page into the captured frame.
    const v = document.createElement('video');
    v.muted = true; v.srcObject = stream; await v.play();
    const c = document.createElement('canvas');
    const r = target.getBoundingClientRect();
    const sx = v.videoWidth / window.innerWidth, sy = v.videoHeight / window.innerHeight;
    c.width = Math.round(r.width * sx); c.height = Math.round(r.height * sy);
    const ctx = c.getContext('2d')!;
    let on = true;
    const draw = () => {
      if (!on) return;
      ctx.drawImage(v, r.left * sx, r.top * sy, r.width * sx, r.height * sy, 0, 0, c.width, c.height);
      if ('requestVideoFrameCallback' in v) v.requestVideoFrameCallback(draw); else requestAnimationFrame(draw);
    };
    draw();
    out = c.captureStream(60);
    cropped = true;
    stopCanvas = () => { on = false; v.srcObject = null; };
  }
  const type = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'].find((t) => MediaRecorder.isTypeSupported(t)) ?? '';
  const rec = new MediaRecorder(out, { mimeType: type || undefined, videoBitsPerSecond: 16_000_000 });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  rec.start(250);
  const end = () => { stopCanvas(); stream.getTracks().forEach((t) => t.stop()); out.getTracks().forEach((t) => t.stop()); };
  return {
    cropped,
    cancel: () => { try { rec.stop(); } catch { /* already stopped */ } end(); },
    stop: () => new Promise<Blob>((resolve) => {
      rec.onstop = () => { end(); resolve(new Blob(chunks, { type: type || 'video/webm' })); };
      rec.stop();
    }),
  };
}
