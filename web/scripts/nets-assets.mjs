// Puts the net analyser's model files in public/nets/ before a build or dev server. Nothing here is
// committed: the WebAssembly runtime comes from the pinned npm package, and the two pose models are
// downloaded from Google's model store at a fixed version and checked against their SHA-256 hashes.
// A failed download does not stop the build: the rest of the site still deploys, and the analyser page
// says it is unavailable.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(web, 'public', 'nets');
const cache = join(web, '.cache', 'nets');
mkdirSync(join(out, 'wasm'), { recursive: true });
mkdirSync(cache, { recursive: true });

const pkg = join(web, 'node_modules', '@mediapipe', 'tasks-vision');
for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) copyFileSync(join(pkg, 'wasm', f), join(out, 'wasm', f));
copyFileSync(join(pkg, 'LICENSE'), join(out, 'LICENSE.txt'));
if (existsSync(join(pkg, 'NOTICE'))) copyFileSync(join(pkg, 'NOTICE'), join(out, 'NOTICE.txt'));

// MediaPipe Pose Landmarker models (BlazePose GHUM 3D), float16, version 1. Apache License 2.0.
const MODELS = {
  heavy: { url: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/1/pose_landmarker_heavy.task', sha256: '64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b' },
  full: { url: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task', sha256: '5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1' },
};
const sha = (b) => createHash('sha256').update(b).digest('hex');

let ok = true;
for (const [name, m] of Object.entries(MODELS)) {
  const file = `pose_landmarker_${name}.task`;
  const cached = join(cache, file);
  if (!existsSync(cached) || sha(readFileSync(cached)) !== m.sha256) {
    let got = null;
    for (let attempt = 1; attempt <= 3 && !got; attempt++) {
      try {
        const res = await fetch(m.url, { signal: AbortSignal.timeout(120_000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const buf = Buffer.from(await res.arrayBuffer());
        if (sha(buf) !== m.sha256) throw new Error('checksum does not match the pinned model');
        got = buf;
      } catch (e) {
        console.warn(`nets-assets: ${file} attempt ${attempt} failed: ${e.message}`);
      }
    }
    if (!got) { ok = false; continue; }
    writeFileSync(cached + '.part', got);
    renameSync(cached + '.part', cached);
  }
  copyFileSync(cached, join(out, file));
}
writeFileSync(join(out, 'ready.json'), JSON.stringify({ ok, models: Object.keys(MODELS) }));
if (!ok) console.log('::warning::Net analyser models could not be downloaded. The site builds without them and the analyser page says it is unavailable.');
else console.log('nets-assets: runtime and models ready');
