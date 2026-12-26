/**
 * Live updates (spec 015 T071/T072): what the database says when a job changes, and what the
 * browser gets. Shared by the server (api/events, server/services/liveHub.ts) and the browser
 * (lib/useLiveUpdates.ts). Switch: LIVE_UPDATES (server) / NEXT_PUBLIC_LIVE_UPDATES (browser),
 * 'on' to use; unset = no stream, the pages poll as before.
 */

/** The Postgres NOTIFY channel the jobs trigger sends on (server/services/liveUpdatesSchema.ts) */
export const LIVE_CHANNEL = 'live_updates'
/** The server sends a ping this often, so proxies don't close a quiet stream and the browser knows it's alive */
export const HEARTBEAT_MS = 15_000
/** The browser gives the stream up when nothing (not even a ping) came for this long */
export const WATCHDOG_MS = 30_000
/** With the stream up, the progress checks still run this often (the fallback) */
export const LIVE_FALLBACK_MS = 30_000

/** One change of a job, as the trigger reports it (account id included, for the server only) */
export type JobNotice = {
  id: string
  kind: string
  status: string
  userId: string | null
  videoId: string | null
  clipId: string | null
  pct: number | null
}

/** What the browser gets: the job, its status and progress, and which video / clip it belongs to */
export type LiveEvent = { id: string; kind: string; status: string; videoId?: string; clipId?: string; pct?: number }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v)

const uuidOrNull = (v: unknown) => (isUuid(v) ? v.toLowerCase() : null)
const shortText = (v: unknown, max: number) => (typeof v === 'string' && v.length > 0 ? v.slice(0, max) : null)

/** Reads the trigger's JSON; anything else (a ping, garbage) is null. Never throws. */
export function parseJobNotice(raw: string): JobNotice | null {
  let o: unknown
  try { o = JSON.parse(raw) } catch { return null }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null
  const r = o as Record<string, unknown>
  const id = uuidOrNull(r.id)
  const kind = shortText(r.k, 40)
  const status = shortText(r.s, 20)
  if (!id || !kind || !status) return null
  const n = r.p == null ? NaN : Number(r.p)
  const pct = Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n) : null
  return { id, kind, status, userId: uuidOrNull(r.u), videoId: uuidOrNull(r.v), clipId: uuidOrNull(r.c), pct }
}

/** The browser's copy: no account id */
export function toLiveEvent(n: JobNotice): LiveEvent {
  const e: LiveEvent = { id: n.id, kind: n.kind, status: n.status }
  if (n.videoId) e.videoId = n.videoId
  if (n.clipId) e.clipId = n.clipId
  if (n.pct != null) e.pct = n.pct
  return e
}

/** One server-sent event */
export const sseFrame = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
