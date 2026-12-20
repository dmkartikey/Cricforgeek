// Puts the net analyser's model files in public/nets/ before a build or dev server. Nothing here is
// committed: the WebAssembly runtimes come from the pinned npm packages, the two MediaPipe pose models are
// downloaded from Google's model store at a fixed version, and the YOLOX + RTMPose models from OpenMMLab's
// download server; every model is checked against its SHA-256 hash.
// A failed download does not stop the build: the rest of the site still deploys, and the analyser page
// says it is unavailable.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(web, 'public', 'nets');
const cache = join(web, '.cache', 'nets');
mkdirSync(join(out, 'wasm'), { recursive: true });
mkdirSync(join(out, 'ort'), { recursive: true });
mkdirSync(cache, { recursive: true });

const pkg = join(web, 'node_modules', '@mediapipe', 'tasks-vision');
for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) copyFileSync(join(pkg, 'wasm', f), join(out, 'wasm', f));
copyFileSync(join(pkg, 'LICENSE'), join(out, 'LICENSE.txt'));
if (existsSync(join(pkg, 'NOTICE'))) copyFileSync(join(pkg, 'NOTICE'), join(out, 'NOTICE.txt'));

// onnxruntime-web for the YOLOX + RTMPose engine. The default build (WebGPU, with the plain WebAssembly
// CPU path as fallback) loads this one runtime; its loader script is copied too in case it is fetched.
const ort = join(web, 'node_modules', 'onnxruntime-web');
for (const f of ['ort-wasm-simd-threaded.jsep.wasm', 'ort-wasm-simd-threaded.jsep.mjs']) copyFileSync(join(ort, 'dist', f), join(out, 'ort', f));
if (existsSync(join(ort, 'LICENSE'))) copyFileSync(join(ort, 'LICENSE'), join(out, 'ort', 'LICENSE.txt')); // MIT; the npm package ships none today

// MediaPipe Pose Landmarker models (BlazePose GHUM 3D), float16, version 1. Apache License 2.0.
const MODELS = {
  heavy: { url: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/1/pose_landmarker_heavy.task', sha256: '64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b' },
  full: { url: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task', sha256: '5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1' },
};
// YOLOX-tiny person detector (HumanArt) and RTMPose-m body with feet (Halpe-26), as published by OpenMMLab
// for rtmlib. Apache License 2.0. Each zip holds an end2end.onnx; the hash pins that ONNX file.
const RTM = {
  'yolox_tiny_humanart.onnx': { url: 'https://download.openmmlab.com/mmpose/v1/projects/rtmposev1/onnx_sdk/yolox_tiny_8xb8-300e_humanart-6f3252f9.zip', sha256: 'ceb11c07298f95c50d7c5abeb906d03340c85f23aa79e3e66966e7fb6c307250' },
  'rtmpose_m_halpe26.onnx': { url: 'https://download.openmmlab.com/mmpose/v1/projects/rtmposev1/onnx_sdk/rtmpose-m_simcc-body7_pt-body7-halpe26_700e-256x192-4d3e73dd_20230605.zip', sha256: '26f3a19e61304a600dfb82d1001d41d24343b89fc70a33ffc84657e0b0bf2ecf' },
};
const sha = (b) => createHash('sha256').update(b).digest('hex');

/**
 * The one file in a zip whose name ends with `suffix`. Node has no zip reader, but the format is simple: the
 * central directory at the end lists each entry and where its stored or deflated bytes start.
 */
function unzipOne(buf, suffix) {
  let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('not a zip file');
  const count = buf.readUInt16LE(e + 10);
  let p = buf.readUInt32LE(e + 16);
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('damaged zip directory');
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), noteLen = buf.readUInt16LE(p + 32);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    if (name.endsWith(suffix)) {
      const at = buf.readUInt32LE(p + 42);
      const start = at + 30 + buf.readUInt16LE(at + 26) + buf.readUInt16LE(at + 28);
      const data = buf.subarray(start, start + size);
      if (method === 0) return Buffer.from(data);
      if (method === 8) return inflateRawSync(data);
      throw new Error(`zip method ${method} is not supported`);
    }
    p += 46 + nameLen + extraLen + noteLen;
  }
  throw new Error(`no ${suffix} in the zip`);
}

/** Downloads a pinned file into the cache (three tries) unless a good copy is there. False if it failed. */
async function fetchPinned(file, url, sha256, unpack = (b) => b) {
  const cached = join(cache, file);
  if (existsSync(cached) && sha(readFileSync(cached)) === sha256) return true;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(180_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = unpack(Buffer.from(await res.arrayBuffer()));
      if (sha(buf) !== sha256) throw new Error('checksum does not match the pinned model');
      writeFileSync(cached + '.part', buf);
      renameSync(cached + '.part', cached);
      return true;
    } catch (e) {
      console.warn(`nets-assets: ${file} attempt ${attempt} failed: ${e.message}`);
    }
  }
  return false;
}

let ok = true;
for (const [name, m] of Object.entries(MODELS)) {
  const file = `pose_landmarker_${name}.task`;
  if (!(await fetchPinned(file, m.url, m.sha256))) { ok = false; continue; }
  copyFileSync(join(cache, file), join(out, file));
}
for (const [file, m] of Object.entries(RTM)) {
  if (!(await fetchPinned(file, m.url, m.sha256, (zip) => unzipOne(zip, 'end2end.onnx')))) { ok = false; continue; }
  copyFileSync(join(cache, file), join(out, file));
}
writeFileSync(join(out, 'ready.json'), JSON.stringify({ ok, models: ['rtm', ...Object.keys(MODELS)] }));
if (!ok) console.log('::warning::Net analyser models could not be downloaded. The site builds without them and the analyser page says it is unavailable.');
else console.log('nets-assets: runtime and models ready');
