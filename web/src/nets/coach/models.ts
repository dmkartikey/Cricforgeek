// The one language model the coach uses: Qwen3 1.7B, 4-bit, Apache License 2.0, as converted for WebLLM by
// the MLC project. Everything is pinned: the model files to a commit, and the program that runs them, its
// settings and its tokenizer to a hash as well, so a change at the source cannot change what runs here.
const LIBS = 'https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/b8abdcc3cf23f1ad9ad72c865377d246961ffdc4/web-llm-models/v0_2_87/base';
const HF = 'https://huggingface.co/mlc-ai';
const TOKENIZER = { 'tokenizer.json': 'sha256-rrEzB6cazY/oGGHZStVKtonfdzMYgJ7tPL55S0SS2uQ=' };

/** Weights 968 MB, tokenizer 11 MB and the runtime program 7 MB. */
export const DOWNLOAD_MB = 986;
export const MODEL_NAME = 'Qwen3 1.7B';

/**
 * The model is not offered to players. Tested on 20 Dec 2026, it turned advice round in 5 of 14 answers ("your
 * head is too close to your foot" for a head too far from it), and no check on its words can catch that.
 * Opening /nets?chat=try shows it, for judging it or a better one.
 */
export const tryingChat = (search = globalThis.location?.search ?? '') => new URLSearchParams(search).get('chat') === 'try';

const common = { low_resource_required: true, overrides: { context_window_size: 4096 } };
export const RECORDS = {
  /** For graphics chips with 16-bit maths: less memory, faster. */
  f16: {
    ...common, model_id: 'Qwen3-1.7B-q4f16_1-MLC', vram_required_MB: 2037,
    model: `${HF}/Qwen3-1.7B-q4f16_1-MLC/resolve/80b3abcec6c3b3f5355dc0cc99cc4fb578f192bc/`,
    model_lib: `${LIBS}/Qwen3-1.7B-q4f16_1_cs1k-webgpu.wasm`,
    integrity: { model_lib: 'sha256-Nj9Nu3ifBRjlIpXR9GhdLWH+rkrE4qapViHkrylFC9c=', config: 'sha256-9ecmtQNj/6roPwY61A3bZzlOfaCQ0lHPVJpp1fiZ1Yo=', tokenizer: TOKENIZER },
  },
  f32: {
    ...common, model_id: 'Qwen3-1.7B-q4f32_1-MLC', vram_required_MB: 2636,
    model: `${HF}/Qwen3-1.7B-q4f32_1-MLC/resolve/bddd4d584cabe19113f7e4ff46fd9e73b4d3dc89/`,
    model_lib: `${LIBS}/Qwen3-1.7B-q4f32_1_cs1k-webgpu.wasm`,
    integrity: { model_lib: 'sha256-VdJHmNvAC8OrigXrlPtIM9N2DG3pEfjyZMP24oIBT6s=', config: 'sha256-8zsy82cfjzivLUXJwSXXSa/qqrhi0uYClW/t9bYPJXs=', tokenizer: TOKENIZER },
  },
};
