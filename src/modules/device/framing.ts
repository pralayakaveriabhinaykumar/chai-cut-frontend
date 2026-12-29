/**
 * Spec 015 stage 4 (T061): faces and camera cuts of one video, found on the device from its decoded
 * frames while the upload runs (framing.worker.ts runs this off the page's main thread).
 *
 * The decoding itself is the device engine's (engine.worker.ts: mp4box.js + WebCodecs, another
 * lane's); it hands every decoded frame here in time order with its own timestamp. Cuts read every
 * frame (a tiny histogram), faces 4 a second. Only results that cover the whole video are sent: a
 * decode that stops halfway, a model file that fails its checksum (models.ts) or a detector that
 * fails mid-way switches that task off for this video and the server does it as today.
 */
import { rolloutOn } from '@/lib/deviceTasks'
import { CutDetector, CUTS_VERSION } from './cuts'
import { FacesCollector, FrameSampler, coversVideo, FACES_VERSION, type Box } from './faces'
import type { DeviceProbe, DeviceResult } from './types'

/** The tasks of this stage the device may run for a video */
export type FramingTasks = { faces: boolean; cuts: boolean; silence: boolean; thumbs: boolean; fingerprint: boolean }
const STAGE4 = ['faces', 'cuts', 'silence', 'thumbs', 'fingerprint'] as const

/**
 * Which of this stage's tasks run on this device for this video: the switch (NEXT_PUBLIC_DEVICE_TASKS,
 * a rollout per task by video id, the same buckets as the server's DEVICE_TASKS) and the device's
 * probe must both allow it. Unset → none (today).
 */
export function framingTasksFor(videoId: string, probe: DeviceProbe | null, spec: string | undefined | null = process.env.NEXT_PUBLIC_DEVICE_TASKS): FramingTasks {
  const out = { faces: false, cuts: false, silence: false, thumbs: false, fingerprint: false }
  if (!probe) return out
  for (const t of STAGE4) out[t] = !!probe.tasks[t] && rolloutOn(spec, t, videoId)
  return out
}

export interface FramingStart { videoId: string; durationMs: number; faces: boolean; cuts: boolean }

/** What the session needs from the browser (injected: tests run without one) */
export interface FramingDeps<F> {
  /** Loads the face reader (models.ts loadFaceDetector + faces.ts facesOfFrame); rejects → faces off */
  loadFaces(): Promise<(frame: F) => Box[]>
  /** A frame's colour histogram (cuts.ts histogramOfFrame) */
  histogramOf(frame: F): Float32Array
}

/** Frames seen from the start to the end of the video with no long hole */
class Coverage {
  private first = -1
  private last = -1
  private gap = 0
  see(t: number) {
    if (this.first < 0) this.first = t
    else this.gap = Math.max(this.gap, t - this.last)
    this.last = t
  }
  covers(durationMs: number, maxGapMs = 1000) {
    return this.first >= 0 && this.first <= maxGapMs && durationMs - this.last <= maxGapMs && this.gap <= maxGapMs
  }
}

export class FramingSession<F> {
  /** Why a task was switched off on this device (absent: it ran or wasn't asked for) */
  readonly off: { faces?: string; cuts?: string } = {}
  private sampler = new FrameSampler()
  private faces = new FacesCollector()
  private cuts = new CutDetector()
  private seen = new Coverage()
  private constructor(private start: FramingStart, private deps: FramingDeps<F>, private readFaces: ((frame: F) => Box[]) | null) {}

  static async start<F>(start: FramingStart, deps: FramingDeps<F>): Promise<FramingSession<F>> {
    let reader: ((frame: F) => Box[]) | null = null
    let why: string | undefined
    if (start.faces) {
      try { reader = await deps.loadFaces() } catch (e) { why = e instanceof Error ? e.message : String(e) }
    }
    const s = new FramingSession(start, deps, reader)
    if (why) s.off.faces = why
    return s
  }

  /** The next decoded frame, in time order (tMs from the file's own timestamps) */
  frame(tMs: number, frame: F): void {
    if (!Number.isFinite(tMs) || tMs < 0) return
    this.seen.see(tMs)
    if (this.start.cuts && !this.off.cuts) {
      try { this.cuts.push(tMs, this.deps.histogramOf(frame)) } catch (e) { this.off.cuts = e instanceof Error ? e.message : String(e) }
    }
    if (this.readFaces && !this.off.faces && this.sampler.take(tMs)) {
      try { this.faces.add(tMs, this.readFaces(frame)) } catch (e) { this.off.faces = e instanceof Error ? e.message : String(e); this.readFaces = null }
    }
  }

  /** The results to send: only tasks that ran to the end of the video */
  finish(): DeviceResult[] {
    const out: DeviceResult[] = []
    const { durationMs } = this.start
    if (this.readFaces && !this.off.faces) {
      const data = this.faces.result()
      if (coversVideo(data.frames, durationMs)) out.push({ task: 'faces', version: FACES_VERSION, data })
    }
    if (this.start.cuts && !this.off.cuts && this.seen.covers(durationMs)) out.push({ task: 'cuts', version: CUTS_VERSION, data: this.cuts.result() })
    return out
  }
}

/**
 * Sends results to the server one by one (POST /api/videos/[videoId]/device-results). Never throws:
 * a result refused or lost just means the server does that task. Returns each task's HTTP status (0 = not sent).
 */
export async function sendDeviceResults(videoId: string, results: DeviceResult[], fetchFn: typeof fetch = fetch): Promise<Record<string, number>> {
  const status: Record<string, number> = {}
  for (const r of results) {
    try {
      const res = await fetchFn(`/api/videos/${videoId}/device-results`, {
        method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(r),
      })
      status[r.task] = res.status
    } catch {
      status[r.task] = 0
    }
  }
  return status
}
