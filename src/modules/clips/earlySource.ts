/**
 * Spec 015 stage 3 (FR-05, T051/T052): where a clip plays from, and whether Export may start, while
 * its video is still uploading. Pure: the clip board passes what it knows.
 *
 * - The uploading tab has the user's own file (modules/upload/localFiles.ts): the clip plays from it,
 *   from its in to its out (a media fragment `#t=in,out`; the player also stops at the out).
 * - Any other tab or device: "still uploading", until the file is in; then from the server as today.
 * - The local file lost mid-upload (moved, renamed): as another tab (server once it's in).
 */

export type ClipSource =
  | { kind: 'local'; src: string; startS: number; endS: number }
  | { kind: 'server'; src: string; startS: number; endS: number }
  | { kind: 'waiting'; text: string }

export const STILL_UPLOADING_HERE = 'Still uploading'
export const STILL_UPLOADING_ELSEWHERE = 'Still uploading on your other device'

const secs = (ms: number) => Math.round(ms) / 1000

export function clipSource(o: {
  startMs: number; endMs: number
  /** This tab's object URL of the file (null: not uploading here, or lost) */
  localUrl: string | null
  /** The server's link to the video (or its editing copy) */
  serverUrl: string | null
  /** The file is in storage (videos.status 'ready') */
  fileIn: boolean
}): ClipSource {
  const startS = secs(o.startMs), endS = secs(Math.max(o.endMs, o.startMs))
  if (o.localUrl) return { kind: 'local', src: `${o.localUrl}#t=${startS},${endS}`, startS, endS }
  if (o.fileIn && o.serverUrl) return { kind: 'server', src: o.serverUrl, startS, endS }
  return { kind: 'waiting', text: o.fileIn ? 'Getting your video ready' : STILL_UPLOADING_ELSEWHERE }
}

export type ExportGate =
  | { state: 'open' }
  /** This tab is uploading: pressing Export queues it, it starts by itself at 100 % */
  | { state: 'wait-here'; label: string; queued: boolean }
  /** Another tab or device is uploading: Export can't start from here yet */
  | { state: 'wait-elsewhere'; label: string }

export function uploadLabel(progress: number): string {
  return `Uploading ${Math.max(0, Math.min(99, Math.floor(progress)))} %…`
}

export function exportGate(o: {
  /** Switch (NEXT_PUBLIC_CLIPS_BEFORE_UPLOAD) */
  on: boolean
  fileIn: boolean
  /** This tab's upload of the video (null: not here) */
  local: { progress: number; done: boolean } | null
  /** An Export already pressed and waiting */
  queued?: boolean
}): ExportGate {
  if (!o.on || o.fileIn || o.local?.done) return { state: 'open' }
  if (o.local) return { state: 'wait-here', label: uploadLabel(o.local.progress), queued: !!o.queued }
  return { state: 'wait-elsewhere', label: STILL_UPLOADING_ELSEWHERE }
}
