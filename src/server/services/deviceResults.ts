/**
 * Spec 015 stage 4 (T060): POST /api/videos/[videoId]/device-results. A capable device finds faces, camera
 * cuts, silences, thumbnail frames and a file fingerprint itself and sends them here as data
 * ({ task, version, data }: modules/device/types.ts DeviceResult). Owner only, rate-limited, size-capped,
 * bounds-checked (modules/device/validate.ts); a newer version replaces an older one. Stored in
 * device_results; the worker reads them (checking again) when the task's rollout is on for the video.
 * Switch: DEVICE_TASKS (server). Unset or 0 for the task → 409, nothing stored (today's behaviour).
 */
import { rolloutOn } from '@/lib/deviceTasks'
import { checkDeviceResult, MAX_RESULT_BYTES, type ResultTask } from '@/modules/device/validate'
import type { FingerprintData } from '@/modules/device/types'

/** A sliding window count per key (per process: each copy of the website counts on its own) */
export class RateLimiter {
  private hits = new Map<string, number[]>()
  constructor(private max: number, private windowMs: number, private now: () => number = Date.now) {}
  /** True when this hit is allowed (and counted) */
  take(key: string): boolean {
    const t = this.now()
    const recent = (this.hits.get(key) ?? []).filter(x => t - x < this.windowMs)
    if (recent.length >= this.max) { this.hits.set(key, recent); return false }
    recent.push(t)
    this.hits.set(key, recent)
    if (this.hits.size > 10_000) this.hits.delete(this.hits.keys().next().value as string)
    return true
  }
}

/** Per user: 5 tasks a video, a few retries, a few uploads a minute */
export const RESULTS_PER_MINUTE = 30
const limiter = new RateLimiter(RESULTS_PER_MINUTE, 60_000)

export interface DeviceResultsDeps {
  env: Record<string, string | undefined>
  limiter: RateLimiter
  videoOf(videoId: string): Promise<{ user_id: string; duration_ms: number | null } | null>
  /** True when stored (no row yet, or the stored one is older) */
  store(videoId: string, task: ResultTask, version: number, data: unknown): Promise<boolean>
  /** After a result is stored (fingerprint: reuse within the account) */
  afterStore?(userId: string, videoId: string, task: ResultTask, data: unknown): Promise<void>
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export type Answer = { status: number; body: Record<string, unknown> }
const answer = (status: number, body: Record<string, unknown>): Answer => ({ status, body })

export async function postDeviceResult(userId: string, videoId: string, raw: string, deps: DeviceResultsDeps = defaultDeps()): Promise<Answer> {
  if (!deps.limiter.take(userId)) return answer(429, { error: 'Too many results. Wait a minute and try again.' })
  if (raw.length > MAX_RESULT_BYTES) return answer(413, { error: 'Result too large' })
  let body: unknown
  try { body = JSON.parse(raw) } catch { return answer(400, { error: 'Body must be JSON' }) }
  if (!UUID.test(videoId)) return answer(404, { error: 'Not found' })
  const video = await deps.videoOf(videoId)
  if (!video || video.user_id !== userId) return answer(404, { error: 'Not found' })
  const task = (body as { task?: unknown } | null)?.task
  if (typeof task !== 'string' || !rolloutOn(deps.env.DEVICE_TASKS, task, videoId)) return answer(409, { error: 'This device task is off' })
  if (!video.duration_ms) return answer(409, { error: 'The video length is not known yet. Try again shortly.' })
  const checked = checkDeviceResult(body, video.duration_ms, videoId)
  if (!checked.ok) return answer(400, { error: checked.error })
  const stored = await deps.store(videoId, checked.task, checked.version, checked.data)
  if (!stored) return answer(409, { error: 'A result of this version or newer is already stored', stored: false })
  if (deps.afterStore) {
    // (never fails the request: the result is stored, reuse is a bonus)
    await deps.afterStore(userId, videoId, checked.task, checked.data).catch(e => console.warn('[device-results] after store:', e instanceof Error ? e.message : e))
  }
  return answer(200, { stored: true })
}

/** Stores a checked result; a newer version replaces an older one, an equal or older one is ignored */
export async function storeDeviceResult(videoId: string, task: ResultTask, version: number, data: unknown): Promise<boolean> {
  const { default: sql } = await import('@/lib/db')
  const { ensureDeviceResultsSchema } = await import('./deviceResultsSchema')
  await ensureDeviceResultsSchema()
  const rows = await sql`
    INSERT INTO device_results (video_id, task, version, data) VALUES (${videoId}, ${task}, ${version}, ${sql.json(data as never)})
    ON CONFLICT (video_id, task) DO UPDATE SET version = EXCLUDED.version, data = EXCLUDED.data, created_at = now()
      WHERE device_results.version < EXCLUDED.version
    RETURNING version`
  return rows.length > 0
}

function defaultDeps(): DeviceResultsDeps {
  return {
    env: process.env,
    limiter,
    videoOf: async videoId => {
      const { default: sql } = await import('@/lib/db')
      const [v] = await sql<{ user_id: string; duration_ms: number | null }[]>`SELECT user_id, duration_ms FROM videos WHERE id = ${videoId}`
      return v ?? null
    },
    store: storeDeviceResult,
    afterStore: async (userId, videoId, task, data) => {
      if (task !== 'fingerprint') return
      const { reuseTranscriptByFingerprint } = await import('./fingerprintReuse')
      await reuseTranscriptByFingerprint(userId, videoId, data as FingerprintData)
    },
  }
}
