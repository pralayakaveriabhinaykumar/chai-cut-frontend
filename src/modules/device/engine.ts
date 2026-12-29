/**
 * Spec 015 device engine, the page's side: runs a task in the Web Worker (engine.worker.ts), made only
 * when it is needed and closed after. Never throws; anything wrong (no Worker, it failed to load, it took
 * too long, Cancel) answers `ok: false` and the upload goes today's way.
 */
import type { SoundCopyResult } from './soundCopy'
import type { EngineReply } from './engineCore'

/** The parts of a Worker used here (the tests pass a stand-in) */
export interface WorkerLike {
  onmessage: ((e: { data: unknown }) => void) | null
  onerror: ((e: unknown) => void) | null
  postMessage(message: unknown): void
  terminate(): void
}

/** A sound copy reads only the file's index: far quicker than this even for a 3-hour video on a phone */
const SOUND_TIMEOUT_MS = 60_000

function realWorker(): WorkerLike {
  return new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module', name: 'device-engine' }) as unknown as WorkerLike
}
const hasWorker = () => typeof Worker !== 'undefined'

let nextId = 1

export async function copySoundOffThread(
  file: Blob,
  opts: { signal?: AbortSignal; timeoutMs?: number; makeWorker?: (() => WorkerLike) | null } = {},
): Promise<SoundCopyResult> {
  const make = opts.makeWorker === undefined ? (hasWorker() ? realWorker : null) : opts.makeWorker
  if (!make) return { ok: false, reason: 'not-supported' }
  if (opts.signal?.aborted) return { ok: false, reason: 'error' }
  let w: WorkerLike
  try { w = make() } catch { return { ok: false, reason: 'error' } }
  const id = nextId++
  return new Promise<SoundCopyResult>(resolve => {
    let settled = false
    const done = (r: SoundCopyResult) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      opts.signal?.removeEventListener('abort', onAbort)
      try { w.terminate() } catch { /* already gone */ }
      resolve(r)
    }
    const onAbort = () => done({ ok: false, reason: 'error' })
    const timer = setTimeout(() => done({ ok: false, reason: 'error' }), opts.timeoutMs ?? SOUND_TIMEOUT_MS)
    opts.signal?.addEventListener('abort', onAbort, { once: true })
    w.onmessage = e => {
      const reply = e.data as EngineReply | null
      if (!reply || reply.id !== id) return
      done(reply.result ?? { ok: false, reason: 'error' })
    }
    w.onerror = () => done({ ok: false, reason: 'error' })
    try { w.postMessage({ id, task: 'sound', file }) } catch { done({ ok: false, reason: 'error' }) }
  })
}
