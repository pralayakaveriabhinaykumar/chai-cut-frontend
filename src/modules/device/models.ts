/**
 * Spec 015 stage 4 (T066, review point 6): the files the device engine downloads to find faces and
 * cut people out (the MediaPipe runtime and its models) are checked against a pinned SHA-256 before
 * use, like SRI on a script tag. A file that doesn't match (a changed CDN copy, a tampered proxy, a
 * new version shipped without updating the pin) is refused: that task is switched off on this device
 * and the server does it as today.
 *
 * Updating @mediapipe/tasks-vision or a model file: update the pins here (models.test.ts checks the
 * pins against public/ and node_modules/).
 */

/** Keep in step with package.json @mediapipe/tasks-vision (and captions/personMask.ts VERSION) */
export const MEDIAPIPE_VERSION = '0.10.35'
const WASM_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/wasm`
export const WASM_LOADER = `${WASM_BASE}/vision_wasm_internal.js`
export const WASM_BINARY = `${WASM_BASE}/vision_wasm_internal.wasm`
/** BlazeFace short range: the same file the worker's face_detect.py reads */
export const FACE_MODEL = '/models/blaze_face_short_range.tflite'
/** The selfie segmenter (person cut-outs): the same file the captions and the export use */
export const SEGMENTER_MODEL = '/models/selfie_segmenter.tflite'

export const PINNED: Readonly<Record<string, string>> = {
  [WASM_LOADER]: 'e7fd9858e8e8f221d9b96eddc11f8e077f263e0b7bbd79d3cbe882b134274f8c',
  [WASM_BINARY]: '6a5c64584c2ab61c763b6e204afbdbc7ce1caf7f5216187322bca8df94f646bc',
  [FACE_MODEL]: 'b4578f35940bf5a1a655214a1cce5cab13eba73c1297cd78e1a04c2380b0152f',
  [SEGMENTER_MODEL]: '191ac9529ae506ee0beefa6b2c945a172dab9d07d1e802a290a4e4038226658b',
}

export class ModelMismatch extends Error {}

export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(d, b => b.toString(16).padStart(2, '0')).join('')
}

/** The file's bytes, only when they match the pin (ModelMismatch otherwise) */
export async function fetchPinned(url: string, fetchFn: typeof fetch = fetch): Promise<ArrayBuffer> {
  const pin = PINNED[url]
  if (!pin) throw new ModelMismatch(`${url} has no pinned checksum`)
  const res = await fetchFn(url)
  if (!res.ok) throw new Error(`${url}: ${res.status}`)
  const bytes = await res.arrayBuffer()
  const got = await sha256Hex(bytes)
  if (got !== pin) throw new ModelMismatch(`${url} does not match its pinned checksum`)
  return bytes
}

/**
 * The MediaPipe runtime from checked bytes: the loader and the binary fetched, checked, and handed to
 * MediaPipe as blob URLs (in place of FilesetResolver.forVisionTasks, which loads them unchecked).
 * SIMD build only: every browser with WebCodecs has WebAssembly SIMD.
 */
export async function pinnedVisionFileset(fetchFn: typeof fetch = fetch): Promise<{ wasmLoaderPath: string; wasmBinaryPath: string }> {
  const [loader, binary] = await Promise.all([fetchPinned(WASM_LOADER, fetchFn), fetchPinned(WASM_BINARY, fetchFn)])
  return {
    wasmLoaderPath: URL.createObjectURL(new Blob([loader], { type: 'text/javascript' })),
    wasmBinaryPath: URL.createObjectURL(new Blob([binary], { type: 'application/wasm' })),
  }
}

/** MediaPipe's face detector from checked files (browser worker only). Rejects: faces stay on the server */
export async function loadFaceDetector(fetchFn: typeof fetch = fetch) {
  const { FaceDetector } = await import('@mediapipe/tasks-vision')
  const [files, model] = await Promise.all([pinnedVisionFileset(fetchFn), fetchPinned(FACE_MODEL, fetchFn)])
  const make = (delegate: 'GPU' | 'CPU') => FaceDetector.createFromOptions(files, {
    baseOptions: { modelAssetBuffer: new Uint8Array(model), delegate },
    runningMode: 'IMAGE',
    // (face_detect.py MIN_SCORE: faces under it are dropped after the squares are merged)
    minDetectionConfidence: 0.5,
  })
  return make('GPU').catch(() => make('CPU'))
}

/** MediaPipe's selfie segmenter from checked files, for thumbnail cut-outs (thumbs.ts grabThumb). Rejects: no cut-outs here */
export async function loadSegmenter(fetchFn: typeof fetch = fetch) {
  const { ImageSegmenter } = await import('@mediapipe/tasks-vision')
  const [files, model] = await Promise.all([pinnedVisionFileset(fetchFn), fetchPinned(SEGMENTER_MODEL, fetchFn)])
  const make = (delegate: 'GPU' | 'CPU') => ImageSegmenter.createFromOptions(files, {
    baseOptions: { modelAssetBuffer: new Uint8Array(model), delegate },
    runningMode: 'IMAGE', outputConfidenceMasks: true, outputCategoryMask: false,
  })
  return make('GPU').catch(() => make('CPU'))
}
