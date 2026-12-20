import { existsSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Security policy for the built site. GitHub Pages cannot send custom headers, so it goes in a <meta> tag.
// Only our own scripts run; styles and fonts may also come from Google Fonts; data is fetched only from this site.
// The net analyser compiles its own WebAssembly pose model ('wasm-unsafe-eval' allows WebAssembly only, not
// eval), plays the player's video from a local blob: URL, and can embed a YouTube player (no-cookie domain).
// The coach's optional chat model is fetched from Hugging Face (huggingface.co hands each file to one of its
// regional hosts under hf.co) and its runtime program from the MLC project's GitHub repository; both are
// pinned in src/nets/coach/models.ts and fetched only when the player presses the download button.
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "frame-src https://www.youtube-nocookie.com",
  // blob: is the person's own video, read on this device to decode it frame by frame.
  `connect-src 'self' blob: ${process.env.VITE_LIVE_API || 'https://cricforgeek-live.dmkartikey.workers.dev'} https://huggingface.co https://*.hf.co https://raw.githubusercontent.com`,
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  'upgrade-insecure-requests',
].join('; ');

const securityMeta = {
  name: 'security-meta',
  apply: 'build' as const,
  transformIndexHtml: (html: string) => html.replace('<meta charset="utf-8" />', `<meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="${CSP}" />
    <meta name="referrer" content="strict-origin-when-cross-origin" />`),
};

// The live site is served from the domain root with real paths (/player/abc), so assets load from "/".
// Preview builds (VITE_PREVIEW=1) use hash routing and relative paths instead.
// Each build gets an id; the app compares it with version.json to know when a newer version is out.
const BUILD_ID = process.env.GITHUB_SHA?.slice(0, 12) || String(Date.now());
const versionFile = {
  name: 'version-file',
  generateBundle(this: any) { this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ id: BUILD_ID }) }); },
};

// onnxruntime-web refers to its 29.5 MB WebAssembly file, so Vite copies it into assets/, but the pose engine
// always loads the copy scripts/nets-assets.mjs puts in nets/ort/. Drop the spare when that copy is there.
const ORT_WASM = 'ort-wasm-simd-threaded.jsep';
const oneOrtWasm = {
  name: 'one-ort-wasm',
  apply: 'build' as const,
  generateBundle(this: any, _o: unknown, bundle: Record<string, { type: string }>) {
    if (!existsSync(new URL(`./public/nets/ort/${ORT_WASM}.wasm`, import.meta.url))) return;
    for (const f of Object.keys(bundle)) if (bundle[f].type === 'asset' && f.includes(ORT_WASM) && f.endsWith('.wasm')) delete bundle[f];
  },
};

export default defineConfig({
  define: { 'import.meta.env.VITE_BUILD_ID': JSON.stringify(BUILD_ID) },
  plugins: process.env.VITE_PREVIEW === '1' ? [react(), oneOrtWasm] : [react(), securityMeta, versionFile, oneOrtWasm],
  base: process.env.VITE_PREVIEW === '1' ? './' : process.env.BASE_PATH || '/',
  build: { outDir: 'dist', chunkSizeWarningLimit: 800 },
});
