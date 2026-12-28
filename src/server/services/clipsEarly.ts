/**
 * Spec 015 stage 3 (FR-05, T050/T052): Make my clips before the upload ends. Switch CLIPS_BEFORE_UPLOAD
 * ('on'; unset = today exactly: none of these functions touch the database then).
 *
 * With the words read first (stage 2, sound first), a video can have its complete transcript while its
 * file is still going up. Then:
 * - Make my clips may start (createAutoClips): the worker finds the moments from the words, and parks
 *   the run before framing until the file is in (worker lib/clipsEarly.ts).
 * - ingest/complete resumes parked runs at once (the worker's sweeper does too, every 20 s).
 * - the clip board shows the moments found while the run waits (earlyMoments), played from the
 *   user's own file in the uploading tab (modules/upload/localFiles.ts).
 * - an export can't start before the file is in (exportWaitsForUpload).
 *
 * "The file is in" = videos.status 'ready' with a storage path (the test the site already uses).
 */
import sql from '@/lib/db'

type Db = typeof sql

export const clipsEarlyOn = (env: Record<string, string | undefined> = process.env) => env.CLIPS_BEFORE_UPLOAD === 'on'

export interface VideoState { status?: string | null; storage_path?: string | null }

export function fileIn(v: VideoState | null | undefined): boolean {
  return !!v && v.status === 'ready' && !!v.storage_path
}

/** Statuses a video can't make clips from at all, early or not */
const DEAD = new Set(['failed', 'awaiting_ok', 'deleted'])

/**
 * Whether Make my clips may start on a video whose file isn't in yet: the switch on, the upload's
 * storage path known (the worker needs it), the video alive, and its transcript complete.
 */
export function mayStartEarlyFor(o: { on: boolean; video: VideoState; transcriptComplete: boolean }): boolean {
  if (!o.on || fileIn(o.video)) return false
  if (!o.video.storage_path || DEAD.has(o.video.status ?? '')) return false
  return o.transcriptComplete
}

/** The video's latest transcript is a reading of the whole video (the worker's loadWords `whole`) */
export async function transcriptComplete(videoId: string, db: Db = sql): Promise<boolean> {
  const [t] = await db`SELECT whole_video FROM transcripts WHERE video_id = ${videoId} ORDER BY created_at DESC LIMIT 1`
  return t?.whole_video === true
}

/** createAutoClips' gate for a video that isn't ready. Off: false at once (no query) */
export async function mayStartEarly(videoId: string, video: VideoState, env: Record<string, string | undefined> = process.env, db: Db = sql): Promise<boolean> {
  const on = clipsEarlyOn(env)
  if (!on || fileIn(video) || !video.storage_path || DEAD.has(video.status ?? '')) return false
  await ensureClipsEarlySchema(db)
  return mayStartEarlyFor({ on, video, transcriptComplete: await transcriptComplete(videoId, db) })
}

let ready: Promise<void> | null = null
/** The columns a parked run keeps (the worker makes the same: its src/schema015/clips-early.ts) */
export function ensureClipsEarlySchema(db: Db = sql): Promise<void> {
  ready ??= (async () => {
    await db`ALTER TABLE ai_edit_jobs ADD COLUMN IF NOT EXISTS waiting_for_video timestamptz`
    await db`ALTER TABLE ai_edit_jobs ADD COLUMN IF NOT EXISTS resume_payload jsonb`
    await db`CREATE INDEX IF NOT EXISTS ai_edit_jobs_waiting ON ai_edit_jobs (video_id) WHERE waiting_for_video IS NOT NULL`
  })().catch(e => { ready = null; throw e })
  return ready
}
/** (tests) */
export function resetClipsEarlySchemaForTests() { ready = null }

/**
 * The file is in (ingest/complete): every parked Make my clips run of this video goes on. Each run is
 * taken once, in the same statement that queues its job (the worker's sweeper runs the same SQL).
 * Off: nothing (the worker's sweeper still drains runs parked before a kill switch). Never throws.
 */
export async function resumeParkedClips(videoId: string, env: Record<string, string | undefined> = process.env, db: Db = sql): Promise<number> {
  if (!clipsEarlyOn(env)) return 0
  try {
    await ensureClipsEarlySchema(db)
    const rows = await db`
      WITH taken AS (
        UPDATE ai_edit_jobs a SET waiting_for_video = NULL
        FROM videos v
        WHERE a.video_id = v.id AND a.waiting_for_video IS NOT NULL AND a.status = 'running' AND a.resume_payload IS NOT NULL
          AND v.status = 'ready' AND v.storage_path IS NOT NULL AND a.video_id = ${videoId}
        RETURNING a.resume_payload
      )
      INSERT INTO jobs (type, payload, status) SELECT 'ai_edit', resume_payload, 'queued' FROM taken RETURNING id`
    return rows.length
  } catch (e) {
    console.warn('[clips-early] could not resume parked runs:', e instanceof Error ? e.message : e)
    return 0
  }
}

export interface EarlyMoment { start_ms: number; end_ms: number; title: string | null; reason: string | null }
export interface EarlyState { waiting: boolean; moments: EarlyMoment[] }

/** The moments a run found, as the worker saved them (ai_edit_jobs.found: Highlight objects) */
export function momentsOf(found: unknown): EarlyMoment[] {
  if (!Array.isArray(found)) return []
  return found.flatMap(h => {
    const o = h as Record<string, unknown> | null
    const s = Number(o?.start_ms), e = Number(o?.end_ms)
    if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return []
    const text = (k: string) => (typeof o?.[k] === 'string' && (o[k] as string).trim() ? (o[k] as string).trim().slice(0, 200) : null)
    return [{ start_ms: Math.round(s), end_ms: Math.round(e), title: text('title'), reason: text('reason') }]
  }).sort((a, b) => a.start_ms - b.start_ms)
}

/** A run waiting for its video, and the moments it found meanwhile (clip board). Off: null (no query) */
export async function earlyMoments(aiEditJobId: string, env: Record<string, string | undefined> = process.env, db: Db = sql): Promise<EarlyState | null> {
  if (!clipsEarlyOn(env)) return null
  try {
    // (read through to_jsonb: works before the column exists)
    const [r] = await db`
      SELECT (to_jsonb(j)->>'waiting_for_video') IS NOT NULL AS waiting, to_jsonb(j)->'found' AS found
      FROM ai_edit_jobs j WHERE id = ${aiEditJobId} AND status = 'running'`
    if (!r?.waiting) return { waiting: false, moments: [] }
    return { waiting: true, moments: momentsOf(r.found) }
  } catch {
    return null
  }
}

export const STILL_UPLOADING = 'Your video is still uploading. The export starts once it is in.'

/** An export needs the file: while it's still going up, it is refused (409). Off: never */
export function exportWaitsForUpload(video: VideoState, env: Record<string, string | undefined> = process.env): boolean {
  return clipsEarlyOn(env) && !!video.status && video.status !== 'ready'
}
