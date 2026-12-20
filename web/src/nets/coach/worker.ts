// Runs the language model with WebLLM, on the player's own graphics chip. Loaded only once the player has
// pressed the download button (or the model is already on the device).
import { MLCEngine, deleteModelAllInfoInCache } from '@mlc-ai/web-llm';
import { RECORDS } from './models.ts';
import { serve, type Model, type Port } from './protocol.ts';

const appConfig = { model_list: Object.values(RECORDS) };
let engine: MLCEngine | null = null;

const model: Model = {
  async load(f16, onProgress) {
    const e = new MLCEngine({ appConfig, initProgressCallback: (r) => onProgress(r.progress, r.text), logLevel: 'WARN' });
    await e.reload(RECORDS[f16 ? 'f16' : 'f32'].model_id);
    engine = e;
  },
  async *reply(messages) {
    if (!engine) throw new Error('The chat model is not loaded.');
    const chunks = await engine.chat.completions.create({
      messages, stream: true, temperature: 0.3, top_p: 0.9, max_tokens: 320,
      extra_body: { enable_thinking: false }, // answer straight away
    });
    for await (const c of chunks) { const t = c.choices[0]?.delta?.content; if (t) yield t; }
  },
  stop() { engine?.interruptGenerate(); },
  async remove() {
    await engine?.unload();
    engine = null;
    for (const r of Object.values(RECORDS)) await deleteModelAllInfoInCache(r.model_id, appConfig);
  },
};

serve(self as unknown as Port, model);
