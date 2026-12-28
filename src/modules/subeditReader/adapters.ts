/**
 * Sub-edit's reader on the device, stage 6: the models as the browser runs them, behind read.ts's `Models`.
 *   onnxruntime-web (wasm) for the ONNX models; MediaPipe for the web 1.0.0 (the server reader's version: the face
 *   points matched it to 0.02 px in the lab) for the face landmarker and YAMNet. The site's own MediaPipe (0.10.35,
 *   other features) is a different package and isn't touched: this one is installed under its own name.
 * Model files come from `files` (pinned and cached by models.ts), never fetched here.
 */
// (the CPU-only build: its runtime is 15 MB, not the 30 MB of the build that can use the graphics chip, which we don't)
import * as ort from 'onnxruntime-web/wasm'
import { FaceLandmarker, FilesetResolver } from 'mediapipe-tasks-vision-1'
import { AudioClassifier, FilesetResolver as AudioFiles } from '@mediapipe/tasks-audio'
import type { Runner, Tensor } from './faces'
import type { Landmarker } from './landmarks'
import type { Models } from './read'
import type { SoundClassifier } from './scene'
import { recCharacters } from './text'

export interface ModelFiles {
  /** A model file's bytes by its name in the manifest (checked against its pin) */
  bytes(name: string): Promise<Uint8Array>
  /** Where the runtimes' own files are served from */
  ortWasm: string
  visionWasm: string
  audioWasm: string
}

/** The files the reader uses (names in models/web/manifest.json; w16 = half-size weights where it changes nothing) */
export const FILES = {
  yunet: 'face_detection_yunet_2023mar.any.onnx',
  sface: 'face_recognition_sface_2021dec.w16.onnx',
  landmarker: 'face_landmarker.task',
  talkLips: 'talk_lips.onnx',
  talkSound: 'talk_sound.onnx',
  talkMatch: 'talk_match.onnx',
  wespeaker: 'voxceleb_resnet34_LM.w16.onnx',
  yolox: 'yolox_nano_8xb8-300e_humanart-40f6f0d0.onnx',
  rtmo: 'rtmo-s_body7_640.w16.onnx',
  unisal: (h: number, w: number) => `unisal_${h}x${w}.w16.onnx`,
  ocrDet: 'ch_PP-OCRv4_det_infer.onnx',
  ocrRec: 'ch_PP-OCRv4_rec_infer.onnx',
  ocrChars: 'ppocr_rec_characters.json',
  yamnet: 'yamnet.tflite',
} as const

/** Model runs in this worker one at a time: onnxruntime-web refuses a run while another is going ("Session already
 * started"); helper workers have their own, so they still run side by side */
let queue: Promise<unknown> = Promise.resolve()
function oneAtATime<T>(fn: () => Promise<T>): Promise<T> {
  const p = queue.then(fn)
  queue = p.catch(() => {})
  return p
}

export async function onnxRunner(bytes: Uint8Array, gpu = false): Promise<Runner> {
  let s: ort.InferenceSession
  try {
    s = await ort.InferenceSession.create(bytes, { executionProviders: gpu ? ['webgpu', 'wasm'] : ['wasm'], graphOptimizationLevel: 'all' })
  } catch (e) {
    if (!gpu) throw e
    s = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' })
  }
  return {
    run: (feeds: Record<string, Tensor>) => oneAtATime(async () => {
      const f: Record<string, ort.Tensor> = {}
      for (const [k, v] of Object.entries(feeds)) f[k] = new ort.Tensor('float32', v.data, v.dims)
      const out = await s.run(f)
      const r: Record<string, Tensor> = {}
      for (const [k, v] of Object.entries(out)) r[k] = { data: v.data as Float32Array, dims: [...v.dims] }
      return r
    }),
  }
}

async function landmarker(files: ModelFiles): Promise<Landmarker> {
  const fs = await FilesetResolver.forVisionTasks(files.visionWasm)
  const lm = await FaceLandmarker.createFromOptions(fs, {
    baseOptions: { modelAssetBuffer: await files.bytes(FILES.landmarker), delegate: 'CPU' },
    runningMode: 'IMAGE', numFaces: 1, minFaceDetectionConfidence: 0.3, minFacePresenceConfidence: 0.3,
    outputFacialTransformationMatrixes: true,
  })
  return {
    detect(rgb: Uint8Array, side: number) {
      const rgba = new Uint8ClampedArray(side * side * 4)
      for (let i = 0; i < side * side; i++) { rgba[4 * i] = rgb[3 * i]; rgba[4 * i + 1] = rgb[3 * i + 1]; rgba[4 * i + 2] = rgb[3 * i + 2]; rgba[4 * i + 3] = 255 }
      const res = lm.detect(new ImageData(rgba, side, side))
      const pts = res.faceLandmarks?.[0]
      if (!pts?.length) return null
      // MediaPipe for the web gives the face pose column by column; the server's (Python) row by row
      const d = res.facialTransformationMatrixes?.[0]?.data
      const matrix = d ? Array.from({ length: 16 }, (_, k) => d[(k % 4) * 4 + Math.trunc(k / 4)]) : null
      return { points: pts.map(p => [p.x, p.y, p.z] as [number, number, number]), matrix }
    },
  }
}

async function classifier(files: ModelFiles): Promise<SoundClassifier> {
  const fs = await AudioFiles.forAudioTasks(files.audioWasm)
  const c = await AudioClassifier.createFromOptions(fs, { baseOptions: { modelAssetBuffer: await files.bytes(FILES.yamnet), delegate: 'CPU' }, maxResults: -1 })
  return {
    classify(win: Float32Array, rate: number) {
      const res = c.classify(win, rate)
      const cats = res[0]?.classifications?.[0]?.categories
      if (!cats) return null
      return Object.fromEntries(cats.map(x => [x.categoryName, x.score]))
    },
  }
}

/** Models to run on the graphics chip. None: onnxruntime-web 1.31's WebGPU run failed on RTMO in the lab
 * (buffer_manager.cc, 2026-12-29); everything runs on the CPU (WebAssembly) until a version that passes */
export const ON_GPU: ReadonlySet<string> = new Set()

/** Every model the reader needs, loaded (about 90 MB of files the first time; the browser keeps them after).
 * gpu: which run on the graphics chip when the device has WebGPU (others, and every model without it, on the CPU).
 * only: load just these (a helper worker runs a few of them); the rest answer with an error if used. */
export async function loadModels(files: ModelFiles, threads = 1, gpu: ReadonlySet<string> = ON_GPU, only?: ReadonlySet<keyof Models>, wasmBinary?: ArrayBuffer): Promise<Models> {
  ort.env.wasm.wasmPaths = files.ortWasm
  ort.env.wasm.numThreads = threads
  // (the runtime's bytes, fetched once by the main worker and handed to each helper: no worker downloads it again)
  if (wasmBinary) ort.env.wasm.wasmBinary = wasmBinary
  // (the graphics chip asked for only when some model would use it: asking can hang in a nested worker)
  const hasGpu = gpu.size > 0 && typeof navigator !== 'undefined' && 'gpu' in navigator && !!(await (navigator as any).gpu.requestAdapter().catch(() => null))
  const onGpu = (key: string) => hasGpu && gpu.has(key)
  const want = (k: keyof Models) => !only || only.has(k)
  const missing = (k: string): any => ({ run: () => { throw new Error(`${k} isn't loaded in this worker`) }, detect: () => { throw new Error(`${k} isn't loaded in this worker`) }, classify: () => { throw new Error(`${k} isn't loaded in this worker`) } })
  const runAs = async (key: keyof Models, name: string) => (want(key) ? onnxRunner(await files.bytes(name), onGpu(key)) : missing(key))
  const unisal = new Map<string, Promise<Runner>>()
  const chars = want('ocrChars') ? JSON.parse(new TextDecoder().decode(await files.bytes(FILES.ocrChars))) as string[] : []
  return {
    yunet: await runAs('yunet', FILES.yunet),
    sface: await runAs('sface', FILES.sface),
    landmarker: want('landmarker') ? await landmarker(files) : missing('landmarker'),
    talkLips: await runAs('talkLips', FILES.talkLips),
    talkSound: await runAs('talkSound', FILES.talkSound),
    talkMatch: await runAs('talkMatch', FILES.talkMatch),
    wespeaker: await runAs('wespeaker', FILES.wespeaker),
    yolox: await runAs('yolox', FILES.yolox),
    rtmo: await runAs('rtmo', FILES.rtmo),
    unisal: ([h, w]) => {
      const k = `${h}x${w}`
      if (!unisal.has(k)) unisal.set(k, runAs('unisal', FILES.unisal(h, w)))
      return unisal.get(k)!
    },
    ocrDet: await runAs('ocrDet', FILES.ocrDet),
    ocrRec: await runAs('ocrRec', FILES.ocrRec),
    ocrChars: recCharacters(chars),
    yamnet: want('yamnet') ? await classifier(files) : missing('yamnet'),
  }
}

/** onnxruntime-web's runtime file (the CPU-only build's), fetched once */
export async function ortRuntime(files: ModelFiles): Promise<ArrayBuffer> {
  const r = await fetch(`${files.ortWasm}ort-wasm-simd-threaded.wasm`)
  if (!r.ok) throw new Error(`the reader's runtime could not be fetched (${r.status})`)
  return r.arrayBuffer()
}
