// The page's side of the coach's chat: whether this device can run the model, loading it, and asking it
// questions with the fact sheet in hand. No question or answer leaves the device.
import { Guard } from './guard.ts';
import { RECORDS } from './models.ts';
import type { FromWorker, Msg, Port, ToWorker } from './protocol.ts';
import { praisesFault, type Route } from './route.ts';

export type Support = { ok: true; f16: boolean } | { ok: false; why: string };

/** Asks the browser before anything is downloaded. */
export async function support(nav: any = globalThis.navigator): Promise<Support> {
  const no = (why: string): Support => ({ ok: false, why });
  if (!nav?.gpu) return no('This browser cannot run the chat model (it has no WebGPU). Recent Chrome, Edge or Safari on a computer usually can.');
  let gpu: any = null;
  try { gpu = await nav.gpu.requestAdapter({ powerPreference: 'high-performance' }); } catch { /* reported below */ }
  if (!gpu) return no('This device has no graphics chip the chat model can use.');
  if (nav.deviceMemory && nav.deviceMemory < 4) return no('This device does not have enough memory for the chat model, which needs about 2 GB free.');
  return { ok: true, f16: !!gpu.features?.has?.('shader-f16') };
}

/** Whether the model's files are already on this device, so opening it needs no download. */
export async function downloaded(f16: boolean): Promise<boolean> {
  try {
    const r = RECORDS[f16 ? 'f16' : 'f32'];
    // The note is written only after a full load; the browser may have cleared the files since.
    return localStorage.getItem('cfg.nets.coach') === r.model && (await caches.has('webllm/model'));
  } catch { return false; }
}
const mark = (f16: boolean | null) => {
  try { if (f16 == null) localStorage.removeItem('cfg.nets.coach'); else localStorage.setItem('cfg.nets.coach', RECORDS[f16 ? 'f16' : 'f32'].model); } catch { /* storage blocked: asks again next time */ }
};

const stopped = () => new DOMException('Stopped', 'AbortError');
type WorkerPort = Port & { terminate?: () => void; onerror?: ((e: any) => void) | null };
const realWorker = (): WorkerPort => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'net-coach' }) as unknown as WorkerPort;

export class ChatEngine {
  private port: WorkerPort | null = null;
  private heard: ((m: FromWorker) => void) | null = null;
  private fail: ((e: Error) => void) | null = null;
  private n = 0;
  ready = false;
  private make: () => WorkerPort;
  constructor(make: () => WorkerPort = realWorker) { this.make = make; }

  private open() {
    if (this.port) return this.port;
    const p = this.make();
    p.onmessage = (e) => this.heard?.(e.data as FromWorker);
    p.onerror = (e) => { const f = this.fail; this.close(); f?.(new Error(e?.message || 'The chat model stopped working.')); };
    return (this.port = p);
  }
  private send(m: ToWorker) { this.open().postMessage(m); }

  /** One exchange with the worker at a time; `on` returns true once it is over. */
  private talk(m: ToWorker, on: (r: FromWorker) => boolean, signal: AbortSignal | undefined, onAbort: () => void): Promise<void> {
    if (signal?.aborted) return Promise.reject(stopped());
    if (this.heard) return Promise.reject(new Error('The coach is still busy with the last question.'));
    return new Promise<void>((resolve, reject) => {
      const end = (f: () => void) => { this.heard = null; this.fail = null; signal?.removeEventListener('abort', abort); f(); };
      const abort = () => onAbort();
      this.fail = (e) => end(() => reject(e));
      this.heard = (r) => {
        if (r.type === 'error') end(() => reject(new Error(r.message)));
        else if (on(r)) end(() => (signal?.aborted ? reject(stopped()) : resolve()));
      };
      signal?.addEventListener('abort', abort, { once: true });
      try { this.send(m); } catch (e) { end(() => reject(e as Error)); }
    });
  }

  /** Downloads the model the first time, then starts it. Stopping keeps the parts already downloaded. */
  async load(f16: boolean, onProgress: (frac: number) => void, signal?: AbortSignal): Promise<void> {
    if (this.ready) return;
    await this.talk({ type: 'load', f16 }, (r) => { if (r.type === 'progress') onProgress(Math.max(0, Math.min(1, r.frac))); return r.type === 'ready'; },
      signal, () => { const f = this.fail; this.close(); f?.(stopped()); });
    this.ready = true;
    mark(f16);
  }

  async ask(messages: Msg[], onPiece: (text: string) => void, signal?: AbortSignal): Promise<void> {
    const id = ++this.n;
    await this.talk({ type: 'ask', id, messages }, (r) => {
      if (r.type === 'piece' && r.id === id && !signal?.aborted) onPiece(r.text);
      return r.type === 'done' && r.id === id;
    }, signal, () => this.send({ type: 'stop' }));
  }

  /** Deletes the model from this device. */
  async remove(): Promise<void> {
    await this.talk({ type: 'remove' }, (r) => r.type === 'removed', undefined, () => {});
    mark(null);
    this.close();
  }

  /** Ends whatever is running, so nothing is left waiting for an answer that cannot come. */
  close() {
    const waiting = this.fail;
    this.port?.terminate?.(); this.port = null; this.heard = null; this.fail = null; this.ready = false;
    waiting?.(stopped());
  }
}

const EXPLAIN = `You are a friendly cricket coach. Reword the CHECKED ANSWER for a club player. Keep every instruction exactly the same way round: if it says to put something over, do not say beside. Add nothing. 2 to 4 short sentences.`;
const EXAMPLE: Msg[] = [
  { role: 'user', content: 'CHECKED ANSWER\nMAIN POINT: Wide stance. Your feet are far apart, so it is slow to move.\nDRILL: Set your feet shoulder width apart and check it on video before each net.\n\nQUESTION: Why am I slow on my feet?' },
  { role: 'assistant', content: 'Your feet are too far apart while you wait, and that makes it slow to get moving. Bring them in to about shoulder width. Check it on video before each net until it feels normal.' },
];

/** Rules, the checked facts and the question. Earlier talk is left out: a small model mixes old answers into new ones. */
export function prompt(r: Extract<Route, { by: 'model' }>, question: string): Msg[] {
  return [{ role: 'system', content: EXPLAIN }, ...EXAMPLE, { role: 'user', content: `CHECKED ANSWER\n${r.brief}\n\nQUESTION: ${question.slice(0, 500)}` }];
}

export type Reply = { text: string; from: 'model' | 'sheet'; stopped: boolean };

/**
 * Has the model explain a checked answer. Every sentence is checked before it is shown. If one had to go, what
 * is left may no longer make sense, so the checked answer is given instead.
 */
export async function askCoach(engine: Pick<ChatEngine, 'ask'>, r: Extract<Route, { by: 'model' }>, question: string, onText: (t: string) => void, signal?: AbortSignal): Promise<Reply> {
  const g = new Guard(`${r.brief}\n${question}`, (s) => praisesFault(s, r.faulty));
  let cut = false;
  try { await engine.ask(prompt(r, question), (p) => onText(g.push(p)), signal); } catch (e) {
    if (!(e instanceof DOMException && e.name === 'AbortError')) throw e;
    cut = true;
  }
  // Stopped part-way, the last sentence is unfinished: leave it out.
  if (cut) return { text: g.text.trim(), from: 'model', stopped: true };
  const text = g.end();
  return g.dropped || text.length < 40 ? { text: r.draft, from: 'sheet', stopped: false } : { text, from: 'model', stopped: false };
}
