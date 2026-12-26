/**
 * Spec 015 stage 4 (T060): the server's check of a device result before it is stored. A device can be
 * anyone's browser, so nothing is trusted: times must lie inside the video, boxes inside the frame,
 * counts must be sane for the video's length. At worst a tampered result frames that user's own clip
 * badly; billing never reads these. Pure: no browser or server APIs (the worker checks again on read).
 */
import type { CutsData, DeviceTask, FacesData, FingerprintData, SilenceData } from './types'
import type { ThumbsData } from './thumbs'

/** The tasks this endpoint takes (sound and copy have their own paths) */
export const RESULT_TASKS = ['faces', 'cuts', 'silence', 'thumbs', 'fingerprint'] as const
export type ResultTask = typeof RESULT_TASKS[number]

/** The largest body the endpoint reads (a 2-hour video's faces at 4 a second is ≈ 3–4 MB) */
export const MAX_RESULT_BYTES = 8 * 1024 * 1024
/** The longest video a result is taken for (the site's own upload limit is lower) */
export const MAX_VIDEO_MS = 6 * 3600_000
/** Faces: samples a second (the server reads 4), faces kept per sample (the server keeps at most 6) */
export const MAX_FACES_FPS = 10
export const MAX_BOXES = 10
/** Cuts: at most one per quarter second on average */
const MAX_CUTS_PER_S = 4
/** Silences: the worker's shortest silence is 0.6 s, so at most one per 0.3 s (a silence + a sound) */
const MIN_SILENCE_GAP_MS = 300
/** Thumbs: frames */
export const MAX_THUMBS = 500
/** Fingerprint: the length the device read may differ this much from the one stored for the video */
export const FINGERPRINT_DURATION_SLACK_MS = 1500
/** Largest file a fingerprint is taken for (bytes) */
const MAX_FILE_BYTES = 64 * 1024 ** 3
/** Rounding slack for 0–1 box edges */
const EDGE = 1e-3

export type Checked =
  | { ok: true; task: ResultTask; version: number; data: unknown }
  | { ok: false; error: string }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isInt = (v: unknown): v is number => Number.isInteger(v)
const fail = (error: string): Checked => ({ ok: false, error })

/** Times are whole ms inside [0, duration] */
const inVideo = (t: unknown, durationMs: number): t is number => isInt(t) && (t as number) >= 0 && (t as number) <= durationMs

/**
 * Checks a POSTed body against the video's length. `videoId` is used for thumbnail keys (they must be
 * the video's own). Returns a clean copy of the data (only the known fields), or why it was refused.
 */
export function checkDeviceResult(body: unknown, durationMs: number, videoId: string): Checked {
  if (!isObj(body)) return fail('body must be an object')
  const { task, version, data } = body
  if (typeof task !== 'string' || !(RESULT_TASKS as readonly string[]).includes(task)) return fail('unknown task')
  if (!isInt(version) || (version as number) < 1 || (version as number) > 1_000_000) return fail('version must be a whole number from 1')
  if (!isNum(durationMs) || durationMs <= 0 || durationMs > MAX_VIDEO_MS) return fail('the video length is not known')
  if (!isObj(data)) return fail('data must be an object')
  const t = task as ResultTask
  const clean = t === 'faces' ? checkFaces(data, durationMs)
    : t === 'cuts' ? checkCuts(data, durationMs)
    : t === 'silence' ? checkSilence(data, durationMs)
    : t === 'thumbs' ? checkThumbs(data, durationMs, videoId)
    : checkFingerprint(data, durationMs)
  if (typeof clean === 'string') return fail(clean)
  return { ok: true, task: t, version: version as number, data: clean }
}

function checkFaces(d: Record<string, unknown>, durationMs: number): FacesData | string {
  if (!isNum(d.fps) || d.fps <= 0 || d.fps > MAX_FACES_FPS) return `fps must be above 0 and at most ${MAX_FACES_FPS}`
  if (!Array.isArray(d.frames)) return 'frames must be a list'
  const most = Math.ceil((durationMs / 1000) * d.fps) + 2
  if (d.frames.length > most) return 'too many frames for the video length'
  const frames: FacesData['frames'] = []
  let last = -1
  for (const f of d.frames) {
    if (!isObj(f) || !inVideo(f.t_ms, durationMs)) return 'a frame time is outside the video'
    if ((f.t_ms as number) <= last) return 'frame times must go up'
    last = f.t_ms as number
    if (!Array.isArray(f.boxes) || f.boxes.length > MAX_BOXES) return `each frame has a list of at most ${MAX_BOXES} boxes`
    const boxes: FacesData['frames'][number]['boxes'] = []
    for (const b of f.boxes) {
      if (!isObj(b) || ![b.x, b.y, b.w, b.h, b.score].every(isNum)) return 'a box needs x, y, w, h and score'
      const { x, y, w, h, score } = b as { x: number; y: number; w: number; h: number; score: number }
      if (x < -EDGE || y < -EDGE || w <= 0 || h <= 0 || x + w > 1 + EDGE || y + h > 1 + EDGE) return 'a box is outside the frame'
      if (score < 0 || score > 1) return 'a box score must be 0–1'
      boxes.push({ x, y, w, h, score })
    }
    frames.push({ t_ms: f.t_ms as number, boxes })
  }
  return { fps: d.fps, frames }
}

function checkCuts(d: Record<string, unknown>, durationMs: number): CutsData | string {
  if (!Array.isArray(d.cuts_ms)) return 'cuts_ms must be a list'
  if (d.cuts_ms.length > Math.ceil((durationMs / 1000) * MAX_CUTS_PER_S) + 1) return 'too many cuts for the video length'
  let last = 0
  for (const c of d.cuts_ms) {
    if (!inVideo(c, durationMs) || c <= 0) return 'a cut is outside the video'
    if (c <= last) return 'cuts must go up'
    last = c
  }
  return { cuts_ms: [...d.cuts_ms] as number[] }
}

function checkSilence(d: Record<string, unknown>, durationMs: number): SilenceData | string {
  if (!Array.isArray(d.silences)) return 'silences must be a list'
  if (d.silences.length > Math.ceil(durationMs / MIN_SILENCE_GAP_MS) + 1) return 'too many silences for the video length'
  const out: SilenceData['silences'] = []
  let last = -1
  for (const s of d.silences) {
    if (!isObj(s) || !inVideo(s.start_ms, durationMs) || !inVideo(s.end_ms, durationMs)) return 'a silence is outside the video'
    if ((s.end_ms as number) <= (s.start_ms as number)) return 'a silence must end after it starts'
    if ((s.start_ms as number) < last) return 'silences must go up without overlapping'
    last = s.end_ms as number
    out.push({ start_ms: s.start_ms as number, end_ms: s.end_ms as number })
  }
  return { silences: out }
}

function checkThumbs(d: Record<string, unknown>, durationMs: number, videoId: string): ThumbsData | string {
  if (!isInt(d.w) || !isInt(d.h) || (d.w as number) < 16 || (d.h as number) < 16 || (d.w as number) > 4096 || (d.h as number) > 4096) return 'w and h must be 16–4096'
  if (!Array.isArray(d.frames) || d.frames.length > MAX_THUMBS) return `frames must be a list of at most ${MAX_THUMBS}`
  const own = `^device/${videoId.replace(/[^0-9a-f-]/gi, '')}/thumbs/[A-Za-z0-9_-]{1,64}`
  const keyRe = new RegExp(`${own}\\.jpg$`)
  const cutoutRe = new RegExp(`${own}\\.png$`)
  const frames: ThumbsData['frames'] = []
  let last = -1
  for (const f of d.frames) {
    if (!isObj(f) || !inVideo(f.t_ms, durationMs)) return 'a frame time is outside the video'
    if ((f.t_ms as number) <= last) return 'frame times must go up'
    last = f.t_ms as number
    if (typeof f.key !== 'string' || !keyRe.test(f.key)) return "a frame's key is not this video's"
    if (f.cutout !== undefined && (typeof f.cutout !== 'string' || !cutoutRe.test(f.cutout))) return "a frame's cut-out key is not this video's"
    frames.push({ t_ms: f.t_ms as number, key: f.key, ...(f.cutout !== undefined ? { cutout: f.cutout as string } : {}) })
  }
  return { w: d.w as number, h: d.h as number, frames }
}

function checkFingerprint(d: Record<string, unknown>, durationMs: number): FingerprintData | string {
  if (typeof d.hash !== 'string' || !/^[0-9a-f]{64}$/.test(d.hash)) return 'hash must be 64 hex characters (SHA-256)'
  if (!isInt(d.size) || (d.size as number) <= 0 || (d.size as number) > MAX_FILE_BYTES) return 'size must be the file size in bytes'
  if (!isInt(d.duration_ms) || Math.abs((d.duration_ms as number) - durationMs) > FINGERPRINT_DURATION_SLACK_MS) return "duration_ms does not match the video's length"
  return { hash: d.hash, size: d.size as number, duration_ms: d.duration_ms as number }
}

/** Tasks this endpoint stores, as DeviceTask (for callers that hold the shared type) */
export const isResultTask = (t: DeviceTask | string): t is ResultTask => (RESULT_TASKS as readonly string[]).includes(t)
