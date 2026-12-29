/**
 * Sub-edit's reader on the device: the Web Worker it runs in (the page stays free while it reads).
 *
 * The main reader worker (this script) reads the frames, faces, face points and tracking itself, and starts three
 * helper workers (this same script with ?role=helper) for what can run beside it, each on its own CPU core and
 * with only its own models: bodies + where the eye goes; arms + text; voices + the crowd heard. Every part is a pure
 * function of its input, so the reading is the same as with no helpers (the lab checks it); no helpers (a worker
 * can't start another): all of it here.
 *
 * Main worker, messages in:  { type: 'read', id, source: { file } | { url, size }, startMs, endMs, manifest, base, wasm: { ort, vision, audio }, threads }
 *                            { type: 'cancel', id }
 *              messages out: { type: 'progress', id, stage: 'models' | 'reading', fraction } · { type: 'done', id, cast, thumbs } · { type: 'failed', id, reason }
 * Helper worker: { type: 'init', manifest, base, wasm, models } → { type: 'ready' } | { type: 'failed', reason };
 *                { type: 'run', id, op, args } → { type: 'result', id, value } | { type: 'error', id, reason }
 * The reading only: what it found goes to the server, which checks it and plans (the planner is never here).
 */
import { loadModels, ortRuntime } from './adapters'
import { blobSource, chunkedSource, openMovie, urlSource } from './decode'
import { PinnedModelFiles, type PinnedFile } from './modelFiles'
import { localHelpers, read, type Helpers, type Models } from './read'
import type { Thumb } from './tracker'

interface Setup { manifest: PinnedFile[]; base: string; wasm: { ort: string; vision: string; audio: string } }
interface ReadMsg extends Setup {
  type: 'read'; id: string
  source: { file: Blob } | { url: string; size: number }
  startMs: number; endMs: number; threads?: number
  /** How many arms-and-hands helpers (the lab measures it; else by the device's cores) */
  poseWorkers?: number
}

const post = (m: unknown, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer)
const files = (s: Setup, onBytes?: (got: number) => void) => new PinnedModelFiles(s.manifest, s.base, s.wasm.ort, s.wasm.vision, s.wasm.audio, fetch, onBytes)
const isHelper = typeof location !== 'undefined' && /[?&]role=helper\b/.test(location.search)

// ── Helper worker ───────────────────────────────────────────────────────────────

if (isHelper) {
  let ops: Helpers | null = null
  let helperModels: Models | null = null
  self.onmessage = async (e: MessageEvent) => {
    const m = e.data
    if (m.type === 'init') {
      try {
        const models = await loadModels(files(m), 1, undefined, new Set(m.models as Array<keyof Models>), m.wasmBinary)
        helperModels = models
        ops = localHelpers(models)
        post({ type: 'ready' })
      } catch (err) { post({ type: 'failed', reason: String((err as Error)?.message ?? err) }) }
      return
    }
    if (m.type !== 'run' || !ops) return
    try {
      // ('model': one of this helper's models run as it is, e.g. the lips chunks)
      const value = m.op === 'model'
        ? await (helperModels![m.args[0] as keyof Models] as unknown as { run: (f: unknown) => Promise<unknown> }).run(m.args[1])
        : await (ops[m.op as keyof Helpers] as (...a: unknown[]) => Promise<unknown>)(...m.args)
      post({ type: 'result', id: m.id, value })
    } catch (err) { post({ type: 'error', id: m.id, reason: String((err as Error)?.message ?? err) }) }
  }
}

/** One helper worker, asked by message; null when this browser can't start a worker from a worker */
async function startHelper(setup: Setup, models: Array<keyof Models>, wasmBinary: ArrayBuffer): Promise<((op: keyof Helpers, args: unknown[]) => Promise<any>) | null> {
  if (typeof Worker === 'undefined' || typeof location === 'undefined') return null
  let w: Worker
  try { w = new Worker(`${location.pathname}?role=helper`) } catch { return null }
  const waiting = new Map<number, { ok: (v: unknown) => void; fail: (e: Error) => void }>()
  let next = 1
  const ready = new Promise<boolean>(resolve => {
    w.onmessage = e => {
      const m = e.data
      if (m.type === 'ready') resolve(true)
      else if (m.type === 'failed') resolve(false)
      else if (m.type === 'result') { waiting.get(m.id)?.ok(m.value); waiting.delete(m.id) }
      else if (m.type === 'error') { waiting.get(m.id)?.fail(new Error(m.reason)); waiting.delete(m.id) }
    }
    w.onerror = () => resolve(false)
    // (a helper not ready in a minute is let go: its parts run here instead; a reading never waits on one forever)
    setTimeout(() => resolve(false), 60_000)
  })
  w.postMessage({ type: 'init', manifest: setup.manifest, base: setup.base, wasm: setup.wasm, models, wasmBinary })
  if (!(await ready)) { w.terminate(); return null }
  // A helper that stops later (out of memory, a crash): everything it was asked fails, and so does anything asked
  // after: the reading stops with a reason instead of waiting forever
  let dead: string | null = null
  const stop = (why: string) => {
    if (dead) return
    dead = why
    for (const x of waiting.values()) x.fail(new Error(why))
    waiting.clear()
    w.terminate()
  }
  w.onerror = e => { e.preventDefault?.(); stop(`a reader helper stopped${e.message ? `: ${e.message}` : ''}`) }
  w.onmessageerror = () => stop('a reader helper sent an unreadable answer')
  return (op, args) => new Promise((ok, fail) => {
    if (dead) { fail(new Error(dead)); return }
    const id = next++
    waiting.set(id, { ok, fail })
    w.postMessage({ type: 'run', id, op, args })
  })
}

const OWN: Array<keyof Models> = ['sface', 'talkLips', 'talkSound', 'talkMatch']
/** Faces and their points: helpers taking frames in turn (else this worker) */
const FACES: Array<keyof Models> = ['yunet', 'landmarker']
// (bodies and where the eye goes apart: both are waited for each frame, so neither queues behind the other)
const GROUPS: Array<Array<keyof Models>> = [['yolox'], ['unisal'], ['ocrDet', 'ocrRec', 'ocrChars'], ['wespeaker', 'yamnet']]
/** Arms and hands are the heaviest part (RTMO, about 4 a second): several helpers take turns, by the device's cores */
const cores = () => ((typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : 4) || 4)
/** Helpers for arms and for faces: 2 each on 8 cores or more, else 1 (lab: more than the cores slows everything) */
const poseHelpers = (wanted?: number) => Math.max(1, Math.min(3, wanted ?? (cores() >= 8 ? 2 : 1)))
const faceHelpers = () => (cores() >= 8 ? 2 : 1)

/** This worker's models and the three helpers (bodies + attention; arms + text; voices + crowd). A helper that can't
 * start: its models are loaded here and its parts run here. */
async function prepare(setup: Setup, f: PinnedModelFiles, threads: number, poseCount?: number): Promise<{ models: Models; help: Helpers }> {
  // Every file fetched, checked and kept here first (one progress bar for all; each fetched once): the helpers then
  // find them all in the browser's cache. (UNISAL comes in a size per picture shape: those load when first used.)
  for (const p of setup.manifest) if (!p.name.startsWith('unisal_')) await f.bytes(p.name)
  const runtime = await ortRuntime(f)
  // This worker's own models and the helpers then start together
  const [own, started, posers, finders] = await Promise.all([
    loadModels(f, threads, undefined, new Set(OWN), runtime),
    Promise.all(GROUPS.map(g => startHelper(setup, g, runtime))),
    // (the arms helpers also hold the lips model: they're free by the time the lips are read, after the main pass)
    Promise.all(Array.from({ length: poseHelpers(poseCount) }, () => startHelper(setup, ['rtmo', 'talkLips'], runtime))),
    Promise.all(Array.from({ length: faceHelpers() }, () => startHelper(setup, FACES, runtime))),
  ])
  const pose = posers.filter((h): h is NonNullable<typeof h> => !!h)
  console.info(`[subedit reader] helpers ready: ${started.filter(Boolean).length + pose.length + finders.filter(Boolean).length} of ${started.length + posers.length + finders.length}`)
  const face = finders.filter((h): h is NonNullable<typeof h> => !!h)
  const extra = new Set<keyof Models>()
  // (faces read here too when no face helper could start; and always ready here for the read-again fallback)
  if (!face.length) FACES.forEach(x => extra.add(x))
  started.forEach((h, k) => { if (!h) GROUPS[k].forEach(x => extra.add(x)) })
  if (!pose.length) extra.add('rtmo')
  const models: Models = extra.size ? { ...own, ...pick(await loadModels(f, threads, undefined, extra, runtime), extra) } : own
  const local = localHelpers(models)
  const [a, a2, b, c] = started
  let turn = 0, lipsTurn = 0, faceTurn = 0
  return {
    models,
    help: {
      bodies: a ? p => a('bodies', [p]) : local.bodies,
      attention: a2 ? p => a2('attention', [p]) : local.attention,
      poses: pose.length ? p => pose[turn++ % pose.length]('poses', [p]) : local.poses,
      text: b ? p => b('text', [p]) : local.text,
      prints: c ? (x, l) => c('prints', [x, l]) : local.prints,
      crowd: c ? (x, t) => c('crowd', [x, t]) : local.crowd,
      faces: face.length ? (p, g) => face[faceTurn++ % face.length]('faces', [p, g]) : local.faces,
      lips: pose.length ? { run: feeds => pose[lipsTurn++ % pose.length]('model' as keyof Helpers, ['talkLips', feeds]) } : undefined,
    },
  }
}

function pick(m: Models, keys: Set<keyof Models>): Partial<Models> {
  const out: Partial<Models> = {}
  for (const k of keys) (out as Record<string, unknown>)[k] = m[k]
  return out
}

// ── Main reader worker ──────────────────────────────────────────────────────────

let models: Promise<{ models: Models; help: Helpers }> | null = null
const running = new Map<string, AbortController>()

async function jpeg(t: Thumb): Promise<Blob | null> {
  if (typeof OffscreenCanvas === 'undefined' || !t.width || !t.height) return null
  const c = new OffscreenCanvas(t.width, t.height)
  const ctx = c.getContext('2d')
  if (!ctx) return null
  const img = ctx.createImageData(t.width, t.height)
  for (let i = 0, j = 0; i < t.width * t.height; i++, j += 3) { img.data[4 * i] = t.data[j + 2]; img.data[4 * i + 1] = t.data[j + 1]; img.data[4 * i + 2] = t.data[j]; img.data[4 * i + 3] = 255 }
  ctx.putImageData(img, 0, 0)
  return c.convertToBlob({ type: 'image/jpeg', quality: 0.8 })
}

if (!isHelper) {
  self.onmessage = async (e: MessageEvent<ReadMsg | { type: 'cancel'; id: string }>) => {
    const m = e.data
    if (m.type === 'cancel') { running.get(m.id)?.abort(); return }
    const stop = new AbortController()
    running.set(m.id, stop)
    try {
      // (UNISAL's files: one size per picture shape, fetched when first used, not counted here)
      const total = m.manifest.filter(f => !f.name.startsWith('unisal_')).reduce((s, f) => s + f.bytes, 0)
      if (!models) {
        const f = files(m, got => post({ type: 'progress', id: m.id, stage: 'models', fraction: Math.min(1, got / Math.max(1, total)) }))
        models = prepare(m, f, m.threads ?? 1, m.poseWorkers)
        models.catch(() => { models = null })
      }
      const ready = await models
      // (a link: read in large chunks, kept for all three passes; a file on this computer: read as it is)
      const src = 'file' in m.source ? blobSource(m.source.file) : chunkedSource(urlSource(m.source.url, m.source.size))
      const movie = await openMovie(src)
      const { cast, thumbs } = await read(movie, src, m.startMs, m.endMs, ready.models, {
        signal: stop.signal, helpers: ready.help, progress: f => post({ type: 'progress', id: m.id, stage: 'reading', fraction: f }),
      })
      const pics: Array<{ person: number; jpeg: Blob }> = []
      for (const [person, t] of thumbs) { const b = await jpeg(t); if (b) pics.push({ person, jpeg: b }) }
      post({ type: 'done', id: m.id, cast, thumbs: pics })
    } catch (err) {
      post({ type: 'failed', id: m.id, reason: stop.signal.aborted ? 'cancelled' : String((err as Error)?.message ?? err) })
    } finally {
      running.delete(m.id)
    }
  }
}
