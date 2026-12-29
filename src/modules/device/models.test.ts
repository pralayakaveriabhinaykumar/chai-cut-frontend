import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fetchPinned, sha256Hex, ModelMismatch, PINNED, FACE_MODEL, SEGMENTER_MODEL, WASM_LOADER, WASM_BINARY } from './models'

const fileFetch = (files: Record<string, Uint8Array>) => (async (url: string) => {
  const b = files[url]
  return b ? new Response(b) : new Response('not found', { status: 404 })
}) as typeof fetch

const pub = (p: string) => new Uint8Array(readFileSync(join(process.cwd(), 'public', p)))

test('the model files in public/ match their pinned SHA-256', async () => {
  assert.equal(await sha256Hex(pub(FACE_MODEL).buffer as ArrayBuffer), PINNED[FACE_MODEL])
  assert.equal(await sha256Hex(pub(SEGMENTER_MODEL).buffer as ArrayBuffer), PINNED[SEGMENTER_MODEL])
})

test('the MediaPipe runtime pinned is the installed version (jsDelivr serves the npm files as they are)', async () => {
  const wasm = new Uint8Array(readFileSync(join(process.cwd(), 'node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm')))
  const js = new Uint8Array(readFileSync(join(process.cwd(), 'node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.js')))
  assert.equal(await sha256Hex(wasm.buffer as ArrayBuffer), PINNED[WASM_BINARY])
  assert.equal(await sha256Hex(js.buffer as ArrayBuffer), PINNED[WASM_LOADER])
  const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8'))
  assert.ok(WASM_BINARY.includes(`@${pkg.dependencies['@mediapipe/tasks-vision']}/`))
})

test('a pinned file with the right bytes is handed over', async () => {
  const bytes = pub(FACE_MODEL)
  const got = await fetchPinned(FACE_MODEL, fileFetch({ [FACE_MODEL]: bytes }))
  assert.equal(got.byteLength, bytes.byteLength)
})

test('a changed model file is refused (the task then falls back to the server)', async () => {
  const bytes = pub(FACE_MODEL).slice()
  bytes[1000] ^= 0xff
  await assert.rejects(fetchPinned(FACE_MODEL, fileFetch({ [FACE_MODEL]: bytes })), ModelMismatch)
})

test('a file that is not pinned, or not there, is refused', async () => {
  await assert.rejects(fetchPinned('/models/other.tflite', fileFetch({ '/models/other.tflite': new Uint8Array([1]) })), ModelMismatch)
  await assert.rejects(fetchPinned(FACE_MODEL, fileFetch({})), /404/)
})
