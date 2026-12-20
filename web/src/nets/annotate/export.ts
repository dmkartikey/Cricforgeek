// Saves the annotated video as a file, on this device: each frame is decoded, drawn with its skeleton and
// notes, and encoded again. Frames with notes are frozen long enough to read. Nothing is uploaded.
import type { Side } from '../core/types';
import { paintScene, paintStrip, stripHeight, unit } from './paint';
import { rateFor, type Clip, type Part, type Stop } from './notes';
import { clipLength, fitSize, timeline } from './timeline';

export type SaveOptions = {
  url: string; clips: Clip[]; parts: Part[]; front: Side;
  /** Times real life: 0.25 is four times slower. */
  speed: number; skeleton: boolean;
  /** Heading under the picture for each clip, e.g. "Ball 2 of 6". */
  name: (c: Clip) => string;
  signal: AbortSignal;
  onProgress: (share: number) => void;
};
export type Saved = { blob: Blob; ext: string };

const stopped = () => new DOMException('Stopped', 'AbortError');

/** Why saving cannot work here at all, or null when it might. The full check needs the video's size and is done on saving. */
export const cannotSave = () => (typeof VideoEncoder === 'undefined' || typeof VideoDecoder === 'undefined'
  ? 'This browser cannot make video files. Open this page in a current version of Chrome, Edge, Safari or Firefox to save the video.' : null);

export async function saveVideo(o: SaveOptions): Promise<Saved> {
  const no = cannotSave();
  if (no) throw new Error(no);
  if (!o.clips.length) throw new Error('There is nothing to save yet.');
  const mb = await import('mediabunny');
  let file: Blob;
  try { file = await (await fetch(o.url)).blob(); } catch { throw new Error('The video could not be opened again. Choose the file once more and try again.'); }
  const input = new mb.Input({ formats: mb.ALL_FORMATS, source: new mb.BlobSource(file) });
  let output: InstanceType<typeof mb.Output> | null = null;
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) throw new Error('This browser can play the video but cannot unpack it frame by frame, so it cannot save a copy. Try Chrome or Safari, or convert the video to MP4 (H.264).');

    // Upright size: phones store portrait video on its side with a note to turn it, and draw() follows that note.
    const size = fitSize(await track.getDisplayWidth(), await track.getDisplayHeight());
    const u = unit(size.w, size.h);
    const canvas = document.createElement('canvas');
    canvas.width = size.w;
    const ctx = canvas.getContext('2d', { alpha: false })!;
    const strip = stripHeight(ctx, size.w, u, o.clips.flatMap((c) => c.stops));
    canvas.height = size.h + strip;
    const picture = document.createElement('canvas'); // the frame alone, so it can be shown again when frozen
    picture.width = size.w; picture.height = size.h;
    const pic = picture.getContext('2d', { alpha: false })!;

    const at = { width: canvas.width, height: canvas.height, quality: mb.QUALITY_HIGH };
    const mp4 = await mb.canEncodeVideo('avc', at);
    const codec = mp4 ? 'avc' as const : await mb.getFirstEncodableVideoCodec(['vp9', 'vp8', 'av1'], at);
    if (!codec) throw new Error(`This browser cannot make a video of this size (${canvas.width} × ${canvas.height}). Try Chrome, Edge or Safari on a computer.`);

    const target = new mb.BufferTarget();
    const format = mp4 ? new mb.Mp4OutputFormat({ fastStart: 'in-memory' }) : new mb.WebMOutputFormat();
    output = new mb.Output({ format, target });
    const source = new mb.CanvasSource(canvas, { codec, quality: mb.QUALITY_HIGH, keyFrameInterval: 2 });
    output.addVideoTrack(source);
    await output.start();

    const sink = new mb.VideoSampleSink(track), time = timeline();
    const total = o.clips.reduce((n, c) => n + clipLength(c, rateFor(o.speed, o.parts[c.seg])), 0) || 1;
    let told = 0;
    const draw = (c: Clip, t: number, stop: Stop | null) => {
      const p = o.parts[c.seg];
      ctx.drawImage(picture, 0, 0);
      paintScene(ctx, { k: p.k, i: stop ? stop.i : p.k.at((t - p.t0) * p.scale), w: size.w, h: size.h, s: size.w / p.k.w, skeleton: o.skeleton, stop });
      paintStrip(ctx, { x: 0, y: size.h, w: size.w, h: strip }, u, `${o.name(c)} · ${speedWords(o.speed)}`, stop);
    };
    for (const c of o.clips) {
      const rate = rateFor(o.speed, o.parts[c.seg]), stops = [...c.stops];
      const until = Math.max(c.to, ...stops.map((s) => s.t + 0.002));
      const show = async (t: number, dur: number) => {
        let drawn: Stop | null | undefined;
        for (const f of time.frame(t, dur, rate, stops)) {
          if (o.signal.aborted) throw stopped();
          if (drawn === undefined || drawn !== f.stop) { draw(c, t, f.stop); drawn = f.stop; }
          await source.add(f.at, f.dur); // waits whenever the encoder falls behind
          if (performance.now() - told > 120) { told = performance.now(); o.onProgress(Math.min(0.99, f.at / total)); }
        }
      };
      let end = NaN;
      for await (const s of sink.samples(c.from, until)) {
        try {
          if (o.signal.aborted) throw stopped();
          s.draw(pic, 0, 0, size.w, size.h);
          const dur = s.duration > 0 ? s.duration : 1 / 30;
          end = s.timestamp + dur;
          await show(s.timestamp, dur);
        } finally { s.close(); }
      }
      // A pause just past the last frame of the file is shown on that frame.
      if (stops.length && Number.isFinite(end)) await show(end, Math.max(1e-3, stops[stops.length - 1].t - end + 1e-3));
    }
    if (!time.length) throw new Error('No frames could be read from the video.');
    if (o.signal.aborted) throw stopped();
    await output.finalize();
    o.onProgress(1);
    return { blob: new Blob([target.buffer!], { type: mp4 ? 'video/mp4' : 'video/webm' }), ext: mp4 ? 'mp4' : 'webm' };
  } catch (e) {
    if (output && output.state !== 'finalized' && output.state !== 'canceled') await output.cancel().catch(() => {});
    throw e;
  } finally { input.dispose(); }
}

export const speedWords = (s: number) => (s >= 1 ? 'full speed' : s >= 0.5 ? 'half speed' : s >= 0.25 ? 'quarter speed' : 'one-eighth speed');
