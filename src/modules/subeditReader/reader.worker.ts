/**
 * Sub-edit's reader on the device: the Web Worker it runs in (the page stays free while it reads).
 *
 * Messages in:  { type: 'read', id, source: { file } | { url, size }, startMs, endMs, manifest, base, wasm: { ort, vision, audio }, threads }
 *               { type: 'cancel', id }
 * Messages out: { type: 'progress', id, stage: 'models' | 'reading', fraction }
 *               { type: 'done', id, cast, thumbs: [{ person, jpeg: Blob }] }
 *               { type: 'failed', id, reason }
 * The reading only: what it found goes to the server, which checks it and plans (the planner is never here).
 */
import { loadModels } from './adapters'
import { blobSource, openMovie, urlSource } from './decode'
import { PinnedModelFiles, type PinnedFile } from './modelFiles'
import { read, type Models } from './read'
import type { Thumb } from './tracker'

interface ReadMsg {
  type: 'read'; id: string
  source: { file: Blob } | { url: string; size: number }
  startMs: number; endMs: number
  manifest: PinnedFile[]; base: string; wasm: { ort: string; vision: string; audio: string }; threads?: number
}

let models: Promise<Models> | null = null
const running = new Map<string, AbortController>()
const post = (m: unknown) => (self as unknown as Worker).postMessage(m)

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

self.onmessage = async (e: MessageEvent<ReadMsg | { type: 'cancel'; id: string }>) => {
  const m = e.data
  if (m.type === 'cancel') { running.get(m.id)?.abort(); return }
  const stop = new AbortController()
  running.set(m.id, stop)
  try {
    const total = m.manifest.reduce((s, f) => s + f.bytes, 0)
    if (!models) {
      const files = new PinnedModelFiles(m.manifest, m.base, m.wasm.ort, m.wasm.vision, m.wasm.audio, fetch,
        got => post({ type: 'progress', id: m.id, stage: 'models', fraction: Math.min(1, got / Math.max(1, total)) }))
      models = loadModels(files, m.threads ?? 1)
      models.catch(() => { models = null })
    }
    const ready = await models
    const src = 'file' in m.source ? blobSource(m.source.file) : urlSource(m.source.url, m.source.size)
    const movie = await openMovie(src)
    const { cast, thumbs } = await read(movie, src, m.startMs, m.endMs, ready, {
      signal: stop.signal, progress: f => post({ type: 'progress', id: m.id, stage: 'reading', fraction: f }),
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
