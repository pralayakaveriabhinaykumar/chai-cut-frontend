/**
 * Spec 015 T012 (FR-02): the upload's sound goes first. Switch NEXT_PUBLIC_DEVICE_TASKS, task `sound`, a
 * percentage bucketed by the upload's storage key (the server checks the same: DEVICE_TASKS). Unset → null
 * and nothing at all runs: the upload's requests are today's, byte for byte.
 *
 * On: once the upload has its key, in one tab only (device/uploadLock.ts) and where the device allows it
 * (device/probe.ts), the sound track is copied out in the Web Worker (device/engine.ts → soundCopy.ts), then
 *   POST /api/ingest/sound-sign → PUT the .m4a → POST /api/ingest/sound-done
 * The video's parts wait for the sound PUT (`headStart`, at most HEAD_START_MS), so the sound is in before
 * the first part starts; then they go exactly as today. Anything wrong with the sound is swallowed: the
 * video's upload never sees it, and the server reads the sound from the video as today.
 */
import { rolloutOn } from '@/lib/deviceTasks'
import type { DeviceProbe } from '@/modules/device/types'
import type { SoundCopyResult } from '@/modules/device/soundCopy'

/** The longest the video's parts wait for the sound to be in */
const HEAD_START_MS = 20_000

export interface SoundFirstDeps {
  spec: string | undefined
  probe(): Promise<DeviceProbe>
  lock(file: File): Promise<(() => void) | null>
  copy(file: File, signal: AbortSignal): Promise<SoundCopyResult>
  fetch(url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }): Promise<Response>
  /** One PUT of the sound file: true when it went in */
  put(url: string, blob: Blob, headers: Record<string, string>, signal: AbortSignal): Promise<boolean>
  log(line: string): void
}

export interface SoundFirstRun {
  /** Resolves when the sound is in (or failed, or HEAD_START_MS passed): the video's parts start then */
  headStart(): Promise<void>
  /** The video's id when sound-done made or found it, else null. Never rejects */
  done: Promise<{ videoId: string } | null>
  /** Stop (the upload was cancelled or replaced): a row sound-done made is deleted */
  cancel(): void
}

function realDeps(): SoundFirstDeps {
  return {
    spec: process.env.NEXT_PUBLIC_DEVICE_TASKS,
    probe: async () => (await import('@/modules/device/probe')).probeDevice(),
    lock: async file => { const m = await import('@/modules/device/uploadLock'); return m.acquireDeviceLock(m.deviceLockId(file)) },
    copy: async (file, signal) => (await import('@/modules/device/engine')).copySoundOffThread(file, { signal }),
    fetch: (url, init) => fetch(url, init),
    put: async (url, blob, headers, signal) => (await fetch(url, { method: 'PUT', headers, body: blob, signal })).ok,
    log: line => console.info(line),
  }
}

export function startSoundFirst(
  file: File, storagePath: string,
  opts: { durationMs?: number; title?: string; proEdit?: boolean; headStartMs?: number; deps?: SoundFirstDeps } = {},
): SoundFirstRun | null {
  const deps = opts.deps ?? realDeps()
  if (!rolloutOn(deps.spec, 'sound', storagePath)) return null
  const stop = new AbortController()
  let soundIn!: () => void
  const inPromise = new Promise<void>(r => { soundIn = r })
  let videoId: string | null = null

  const json = (url: string, body: unknown) => deps.fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: stop.signal,
  })
  const done = (async (): Promise<{ videoId: string } | null> => {
    let release: (() => void) | null = null
    const began = Date.now()
    try {
      release = await deps.lock(file)
      if (!release) { deps.log('[sound] another tab is uploading this file: its sound goes from there'); return null }
      const probe = await deps.probe()
      if (!probe.tasks.sound || stop.signal.aborted) return null
      const copied = await deps.copy(file, stop.signal)
      if (!copied.ok) { deps.log(`[sound] not copied (${copied.reason}): the server reads it from the video`); return null }
      const bytes = copied.blob.size
      const signRes = await json('/api/ingest/sound-sign', { storage_path: storagePath, bytes })
      if (!signRes.ok) return null
      const s = await signRes.json() as { url?: string; headers?: Record<string, string> }
      if (typeof s.url !== 'string') return null
      const put = await deps.put(s.url, copied.blob, s.headers ?? { 'Content-Type': 'audio/mp4' }, stop.signal)
      soundIn()
      if (!put) return null
      const doneRes = await json('/api/ingest/sound-done', {
        storage_path: storagePath, bytes, device_probe: probe,
        ...(opts.durationMs ? { duration_ms: opts.durationMs } : {}), ...(opts.title ? { title: opts.title } : {}), ...(opts.proEdit ? { pro_edit: true } : {}),
      })
      if (!doneRes.ok) return null
      const d = await doneRes.json() as { video_id?: string }
      if (typeof d.video_id !== 'string') return null
      videoId = d.video_id
      deps.log(`[sound] ${(bytes / 1024 / 1024).toFixed(1)} MB of sound in after ${((Date.now() - began) / 1000).toFixed(1)} s: words are read while the video uploads`)
      return { videoId }
    } catch (e) {
      if (!stop.signal.aborted) deps.log(`[sound] failed (${e instanceof Error ? e.message : String(e)}): the server reads it from the video`)
      return null
    } finally {
      soundIn()
      try { release?.() } catch { /* gone */ }
    }
  })()

  return {
    headStart: () => new Promise<void>(resolve => {
      const t = setTimeout(resolve, opts.headStartMs ?? HEAD_START_MS)
      void inPromise.then(() => { clearTimeout(t); resolve() })
    }),
    done,
    cancel() {
      stop.abort()
      void done.then(() => {
        if (videoId) deps.fetch(`/api/videos/${videoId}`, { method: 'DELETE' }).catch(() => { /* the row stays: shown as waiting */ })
      })
    },
  }
}
