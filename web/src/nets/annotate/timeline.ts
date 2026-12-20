// The timing of a saved clip: which source frame is shown when, slowed down and frozen on noted frames.
// Kept apart from the video code so it can be tested in Node.
import type { Stop } from './notes.ts';

export type Shown = { /** Seconds into the saved video, and how long it stays. */ at: number; dur: number; /** The pause being shown, if frozen. */ stop: Stop | null };

/** Frames a second while frozen: nothing moves, but players and chat apps cope badly with one very long frame. */
const FREEZE_FPS = 10;

/**
 * Feed it the decoded frames of a clip in order; it answers when to show each. `rate` is the playback rate
 * (0.25 is four times slower than the file). Frames that would pass faster than `maxFps` are skipped.
 */
export function timeline(maxFps = 60) {
  let at = 0, shownTo = 0;
  return {
    get length() { return at; },
    /** Plan for the source frame on screen from `t` for `dur` seconds. `stops` must be sorted and is consumed. */
    frame(t: number, dur: number, rate: number, stops: Stop[]): Shown[] {
      const out: Shown[] = [], d = dur / rate;
      const due: Stop[] = [];
      while (stops.length && stops[0].t < t + dur - 1e-6) due.push(stops.shift()!);
      // Keep real time moving even where a frame is skipped, so the saved speed stays right.
      if (due.length || at + d - shownTo >= 1 / maxFps - 1e-6) { out.push({ at: shownTo, dur: at + d - shownTo, stop: null }); shownTo = at + d; }
      at += d;
      for (const s of due) {
        const n = Math.max(1, Math.round(s.hold * FREEZE_FPS));
        for (let i = 0; i < n; i++) { out.push({ at, dur: s.hold / n, stop: s }); at += s.hold / n; }
        shownTo = at;
      }
      return out;
    },
  };
}

/** How long a clip will run once slowed and paused, for the progress bar. */
export const clipLength = (c: { from: number; to: number; stops: Stop[] }, rate: number, holds = true) =>
  (c.to - c.from) / rate + (holds ? c.stops.reduce((n, s) => n + s.hold, 0) : 0);

/** Even width and height, as H.264 needs, with the short side at most `max`. */
export function fitSize(w: number, h: number, max = 1080): { w: number; h: number } {
  const s = Math.min(1, max / Math.min(w, h)), even = (v: number) => Math.max(2, 2 * Math.round((v * s) / 2));
  return { w: even(w), h: even(h) };
}
