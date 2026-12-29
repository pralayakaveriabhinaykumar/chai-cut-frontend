/// <reference lib="webworker" />
/**
 * Spec 015 stage 4: a Web Worker that finds a video's faces and camera cuts from its decoded frames
 * (framing.ts), off the page's main thread, and sends them to the server when the whole video is done.
 *
 * Messages in (from the device engine, which decodes: engine.worker.ts):
 *   { type: 'start', videoId, durationMs, faces, cuts }   (faces / cuts: framingTasksFor(...))
 *   { type: 'frame', t_ms, frame }                         (a VideoFrame or ImageBitmap, transferred; closed here)
 *   { type: 'end' }                                        (every frame was handed over)
 *   { type: 'abort' }                                      (stop: nothing is sent, the server does it)
 * Messages out:
 *   { type: 'started', off }    { type: 'done', sent: { task: status } }    { type: 'error', error }
 *
 * Nothing creates this worker yet: the engine (another lane) starts it when NEXT_PUBLIC_DEVICE_TASKS
 * allows faces or cuts for the video. Unset → never loaded (today).
 */
import { FramingSession, sendDeviceResults } from './framing'
import { facesOfFrame } from './faces'
import { histogramOfFrame } from './cuts'
import { loadFaceDetector } from './models'

type Frame = VideoFrame | ImageBitmap
type In =
  | { type: 'start'; videoId: string; durationMs: number; faces: boolean; cuts: boolean }
  | { type: 'frame'; t_ms: number; frame: Frame }
  | { type: 'end' }
  | { type: 'abort' }

const scope = self as unknown as DedicatedWorkerGlobalScope
let session: FramingSession<Frame> | null = null
let starting: Promise<void> | null = null
let videoId = ''

const close = (f: Frame) => { try { f.close() } catch { /* already closed */ } }

scope.onmessage = async (e: MessageEvent<In>) => {
  const m = e.data
  try {
    if (m.type === 'start') {
      videoId = m.videoId
      const canvas = new OffscreenCanvas(2, 2), square = new OffscreenCanvas(2, 2), tiny = new OffscreenCanvas(2, 2)
      starting = FramingSession.start<Frame>(m, {
        loadFaces: async () => {
          const detector = await loadFaceDetector()
          return frame => facesOfFrame(detector, frame, canvas, square)
        },
        histogramOf: frame => histogramOfFrame(frame, tiny),
      }).then(s => { session = s; scope.postMessage({ type: 'started', off: s.off }) })
      await starting
    } else if (m.type === 'frame') {
      if (starting) await starting
      try { session?.frame(m.t_ms, m.frame) } finally { close(m.frame) }
    } else if (m.type === 'end') {
      if (starting) await starting
      const results = session?.finish() ?? []
      session = null
      const sent = await sendDeviceResults(videoId, results)
      scope.postMessage({ type: 'done', sent })
    } else if (m.type === 'abort') {
      session = null
      scope.postMessage({ type: 'done', sent: {} })
    }
  } catch (err) {
    session = null
    scope.postMessage({ type: 'error', error: err instanceof Error ? err.message : String(err) })
  }
}
