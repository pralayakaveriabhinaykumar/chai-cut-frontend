/**
 * Sub-edit's reader on the device, the page's side: reads a clip in the reader's Web Worker (reader.worker.ts),
 * reports progress, can be cancelled, and hands back the reading (the cast) for the page to send to the server
 * (POST /api/clips/<clip>/subedit/reading). The planner is never here: only the reading.
 */
import type { PinnedFile } from './modelFiles'

export interface ReaderSetup {
  /** Whether this person's Sub-edit reads on their device (the server's switch) */
  enabled: boolean
  /** The model files' pins and where they're served from (GET /api/subedit/reader) */
  manifest: PinnedFile[]
  base: string
  wasm: { ort: string; vision: string; audio: string }
  /** The worker's script (a classic worker: MediaPipe needs importScripts) */
  workerUrl: string
}

export interface ReadProgress { stage: 'models' | 'reading'; fraction: number }

export class DeviceReadError extends Error {
  constructor(message: string, public cancelled = false) { super(message) }
}

let worker: Worker | null = null
let next = 1

/** Read [startMs, endMs] of the editing copy at `url` (`size` bytes, Range requests) on this device */
export function readOnDevice(setup: ReaderSetup, source: { url: string; size: number } | { file: Blob }, startMs: number, endMs: number,
  onProgress?: (p: ReadProgress) => void, signal?: AbortSignal): Promise<{ cast: unknown }> {
  // One worker for the page, kept between readings: its models stay loaded
  worker ??= new Worker(setup.workerUrl)
  const w = worker
  const id = String(next++)
  return new Promise((resolve, reject) => {
    const done = () => { w.removeEventListener('message', onMsg); w.removeEventListener('error', onErr); signal?.removeEventListener('abort', onAbort) }
    const onMsg = (e: MessageEvent) => {
      const m = e.data
      if (!m || m.id !== id) return
      if (m.type === 'progress') onProgress?.({ stage: m.stage, fraction: m.fraction })
      else if (m.type === 'done') { done(); resolve({ cast: m.cast }) }
      else if (m.type === 'failed') { done(); reject(new DeviceReadError(m.reason, m.reason === 'cancelled')) }
    }
    const onErr = () => { done(); worker?.terminate(); worker = null; reject(new DeviceReadError('the reader stopped')) }
    const onAbort = () => w.postMessage({ type: 'cancel', id })
    w.addEventListener('message', onMsg)
    w.addEventListener('error', onErr)
    signal?.addEventListener('abort', onAbort)
    const threads = typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1
    w.postMessage({ type: 'read', id, source, startMs, endMs, manifest: setup.manifest, base: setup.base, wasm: setup.wasm, threads })
  })
}

/** The reading sent to the server (gzip: a 10-minute clip's reading is a few MB as text) */
export async function sendReading(clipId: string, cast: unknown, pay: boolean, extra: { tryId?: string | null; frame?: boolean } = {}): Promise<Response> {
  const text = JSON.stringify({ cast, pay, ...extra })
  if (typeof CompressionStream !== 'undefined') {
    const gz = await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()
    return fetch(`/api/clips/${clipId}/subedit/reading`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' }, body: gz })
  }
  return fetch(`/api/clips/${clipId}/subedit/reading`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: text })
}

/** The device reader's setup, or null when it isn't on for this person (or can't be fetched) */
export async function readerSetup(): Promise<ReaderSetup | null> {
  const r = await fetch('/api/subedit/reader', { cache: 'no-store' }).catch(() => null)
  if (!r?.ok) return null
  const s = await r.json().catch(() => null) as ReaderSetup | null
  return s?.enabled ? s : null
}
