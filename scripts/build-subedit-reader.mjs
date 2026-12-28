// Builds what the device reader runs in the browser into public/subedit-reader/ (generated, not in git):
//  reader.worker.js — src/modules/subeditReader/reader.worker.ts as a CLASSIC worker script (MediaPipe's loader needs
//                     importScripts, which module workers lack)
//  ort/, vision/, audio/ — the runtimes' own files (onnxruntime-web wasm, MediaPipe for the web 1.0.0) from node_modules
// The model files are not here: they're in storage (api/subedit/reader/models). Runs before build and dev.
import { cpSync, existsSync, mkdirSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'public', 'subedit-reader')
// Without the reader's packages installed (an older checkout: run npm install) it only warns, so dev and builds
// still start; with the device reader switched on (NEXT_PUBLIC_SUBEDIT_READER=device) a build can't go without it
const must = process.env.NEXT_PUBLIC_SUBEDIT_READER === 'device'
try {
mkdirSync(out, { recursive: true })
const { build } = await import('esbuild')
await build({
  entryPoints: [join(root, 'src/modules/subeditReader/reader.worker.ts')], bundle: true, format: 'iife', platform: 'browser', target: 'es2022',
  outfile: join(out, 'reader.worker.js'), minify: true, sourcemap: false, logLevel: 'warning',
})
const copy = (from, to, files) => {
  mkdirSync(join(out, to), { recursive: true })
  for (const f of files) { const src = join(root, 'node_modules', from, f); if (existsSync(src)) cpSync(src, join(out, to, f)) }
}
// (every onnxruntime-web runtime variant: the build in use picks one — plain, jsep, asyncify, jspi — and only it downloads)
copy('onnxruntime-web/dist', 'ort', readdirSync(join(root, 'node_modules/onnxruntime-web/dist')).filter(f => /^ort-wasm.*\.(wasm|mjs)$/.test(f)))
copy('mediapipe-tasks-vision-1/wasm', 'vision', ['vision_wasm_internal.js', 'vision_wasm_internal.wasm', 'vision_wasm_nosimd_internal.js', 'vision_wasm_nosimd_internal.wasm'])
copy('@mediapipe/tasks-audio/wasm', 'audio', ['audio_wasm_internal.js', 'audio_wasm_internal.wasm', 'audio_wasm_nosimd_internal.js', 'audio_wasm_nosimd_internal.wasm'])
console.log('device reader built into public/subedit-reader/')
} catch (e) {
  console.warn(`[subedit-reader] not built (${e?.message ?? e}): Sub-edit on the device won't work until npm install`)
  if (must) process.exitCode = 1
}
