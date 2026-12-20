// Messages between the page and the worker that runs the language model, and the worker's side of them.
// The worker keeps the model's heavy code out of the page and lets loading be stopped at once.
export type Msg = { role: 'system' | 'user' | 'assistant'; content: string };
export type ToWorker = { type: 'load'; f16: boolean } | { type: 'ask'; id: number; messages: Msg[] } | { type: 'stop' } | { type: 'remove' };
export type FromWorker =
  | { type: 'progress'; frac: number; text: string } | { type: 'ready' }
  | { type: 'piece'; id: number; text: string } | { type: 'done'; id: number }
  | { type: 'removed' } | { type: 'error'; id?: number; message: string };

/** The model behind the worker; a stand-in takes its place in the tests. */
export interface Model {
  load(f16: boolean, onProgress: (frac: number, text: string) => void): Promise<void>;
  reply(messages: Msg[]): AsyncIterable<string>;
  stop(): void;
  remove(): Promise<void>;
}
export type Port = { postMessage(m: unknown): void; onmessage: ((e: MessageEvent) => void) | null };

export function serve(port: Port, model: Model) {
  const say = (m: FromWorker) => port.postMessage(m);
  port.onmessage = async ({ data }: MessageEvent<ToWorker>) => {
    const id = data.type === 'ask' ? data.id : undefined;
    try {
      if (data.type === 'load') { await model.load(data.f16, (frac, text) => say({ type: 'progress', frac, text })); say({ type: 'ready' }); }
      else if (data.type === 'ask') { for await (const text of model.reply(data.messages)) say({ type: 'piece', id: data.id, text }); say({ type: 'done', id: data.id }); }
      else if (data.type === 'stop') model.stop();
      else { await model.remove(); say({ type: 'removed' }); }
    } catch (e) { say({ type: 'error', id, message: e instanceof Error ? e.message : String(e) }); }
  };
}
