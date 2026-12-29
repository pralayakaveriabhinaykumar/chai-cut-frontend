/**
 * Spec 015 stage 2 (sound first), the website's side. Switch: DEVICE_TASKS (server) and NEXT_PUBLIC_DEVICE_TASKS
 * (browser), task `sound`, a percentage of uploads; unset = off = today exactly (nothing here runs).
 *
 * The browser copies the video's sound track out (src/modules/device/soundCopy.ts) as soon as the upload has its
 * key, and sends it first:
 *   1. POST /api/ingest/sound-sign  { storage_path, bytes } → a PUT link for `<storage_path minus ext>.sound.m4a`:
 *      15 minutes, `audio/mp4` only, exactly `bytes` long (at most 300 MB).
 *   2. POST /api/ingest/sound-done  { storage_path, bytes, duration_ms?, title?, device_probe?, videoId? }:
 *      the sound file is checked (there, that size, that type); the video's row is made now (today it is made
 *      only when the whole video is in, by ingest/complete), with `audio_key`; `transcribe` is queued with
 *      `audio_key` so the words are read from the sound while the video still uploads. Once per video: a second
 *      call changes nothing.
 *   3. ingest/complete then finishes that row exactly as it makes a new one today (the file's real size, the
 *      plan's checks, the reading counted and charged), and queues its own job only when the sound's job is
 *      not still waiting (that one then finds the video there).
 *
 * A row made at step 2 is told apart by `audio_key IS NOT NULL AND file_size IS NULL` (no new status: the
 * videos_status_check constraint is the worker's and isn't changed). Its status is 'uploaded' meanwhile, the
 * dashboard's "Waiting to start…".
 *
 * The rollout bucket is the upload's storage key (no video id exists before step 2): the browser and the
 * server agree on it (src/lib/deviceTasks.ts rolloutOn).
 */
import { rolloutOn } from '@/lib/deviceTasks'

export const SOUND_TYPE = 'audio/mp4'
export const SOUND_MAX_BYTES = 300 * 1024 * 1024
export const SOUND_URL_TTL_S = 15 * 60
/** Unfinished sound-first rows one account may have at once (each is a reading started before the video is in) */
export const MAX_PENDING_EARLY = 3
/** Sound requests (sign + done) one account may make a minute, per copy of the website */
export const SOUND_PER_MIN = 20

const err = (message: string, status: number) => Object.assign(new Error(message), { status, expose: true })

/** The sound file's key for a video's file (contract: the extension replaced by `.sound.m4a`) */
export function soundKeyFor(storagePath: string): string {
  return storagePath.replace(/\.[^./]+$/, '') + '.sound.m4a'
}

/** Whether this upload takes the sound-first path on the server (DEVICE_TASKS sound, bucket = its storage key) */
export function soundSwitchOn(storagePath: string, spec: string | undefined | null = process.env.DEVICE_TASKS): boolean {
  return rolloutOn(spec, 'sound', storagePath)
}

const ownUpload = (userId: string, key: unknown): key is string =>
  typeof key === 'string' && key.startsWith(`raw/${userId}/`) && !key.includes('..') && !key.endsWith('.sound.m4a') && /\.[A-Za-z0-9]{1,8}$/.test(key)

/** The site's limiter pattern (auth/check, restore-link): a sliding minute per account, in this process */
export function minuteLimiter(perMin: number, now: () => number = Date.now) {
  const hits = new Map<string, number[]>()
  return (who: string): boolean => {
    const t = now()
    const recent = (hits.get(who) ?? []).filter(x => t - x < 60_000)
    if (recent.length >= perMin) { hits.set(who, recent); return false }
    recent.push(t)
    hits.set(who, recent)
    if (hits.size > 5000) hits.delete(hits.keys().next().value as string)
    return true
  }
}

export interface SoundVideoRow { id: string; storage_path: string | null; audio_key: string | null; file_size: number | string | null }

export interface SoundDeps {
  /** DEVICE_TASKS (server) */
  spec: string | undefined | null
  allow(userId: string): boolean
  signPut(key: string, bytes: number, contentType: string, ttlS: number): Promise<string>
  head(key: string): Promise<{ size: number; type: string | null } | null>
  remove(key: string): Promise<void>
  /** The plan's checks an upload start runs (readingUsage.checkBeforeUpload): throws the user's message */
  checkBeforeUpload(userId: string, durationMs: number | null): Promise<void>
  db: {
    videoByPath(userId: string, storagePath: string): Promise<SoundVideoRow | null>
    videoById(userId: string, videoId: string): Promise<SoundVideoRow | null>
    pendingEarly(userId: string): Promise<number>
    /** Makes the row unless one with this storage_path exists (then null) */
    createEarly(userId: string, v: { storagePath: string; audioKey: string; title: string | null; durationMs: number | null; probe: unknown }): Promise<string | null>
    /** Sets audio_key (and the probe) only while it is not set: false when it was (a second call) */
    setSound(videoId: string, audioKey: string, probe: unknown): Promise<boolean>
    /** A transcribe job for the video waiting or running */
    transcribeActive(videoId: string): Promise<boolean>
    queueTranscribe(payload: { video_id: string; storage_path: string; audio_key: string; transcribe_full: false }): Promise<void>
  }
}

const positiveInt = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null)

/** Step 1: the sound file's PUT link */
export async function signSoundUpload(userId: string, body: { storage_path?: unknown; bytes?: unknown } | null, deps: SoundDeps) {
  if (!body || !ownUpload(userId, body.storage_path)) throw err('Not your upload', 403)
  if (!soundSwitchOn(body.storage_path, deps.spec)) throw err('Sound first is off', 409)
  if (!deps.allow(userId)) throw err('Too many requests. Wait a minute and try again.', 429)
  const bytes = positiveInt(body.bytes)
  if (!bytes) throw err('Sound size missing', 400)
  if (bytes > SOUND_MAX_BYTES) throw err('The sound file is too big', 413)
  const key = soundKeyFor(body.storage_path)
  const url = await deps.signPut(key, bytes, SOUND_TYPE, SOUND_URL_TTL_S)
  return { url, key, headers: { 'Content-Type': SOUND_TYPE } }
}

export interface SoundDoneBody {
  storage_path?: unknown; videoId?: unknown; bytes?: unknown; duration_ms?: unknown; title?: unknown; device_probe?: unknown
}

/** A device probe as stored: only a small plain object (it's the browser's word, kept for the numbers) */
function cleanProbe(p: unknown): unknown {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return null
  try { const s = JSON.stringify(p); return s.length <= 2000 ? JSON.parse(s) : null } catch { return null }
}

/** Step 2: the sound is in */
export async function soundDone(userId: string, body: SoundDoneBody | null, deps: SoundDeps): Promise<{ video_id: string; already?: true; queued: boolean }> {
  if (!body) throw err('Invalid request', 400)
  if (!deps.allow(userId)) throw err('Too many requests. Wait a minute and try again.', 429)
  let row: SoundVideoRow | null = null
  if (typeof body.videoId === 'string') {
    if (!/^[0-9a-f-]{36}$/i.test(body.videoId)) throw err('Not found', 404)
    row = await deps.db.videoById(userId, body.videoId)
    if (!row?.storage_path) throw err('Not found', 404)
  }
  const storagePath = row?.storage_path ?? body.storage_path
  if (!ownUpload(userId, storagePath)) throw err('Not your upload', 403)
  if (!soundSwitchOn(storagePath, deps.spec)) throw err('Sound first is off', 409)
  const bytes = positiveInt(body.bytes)
  if (!bytes) throw err('Sound size missing', 400)
  if (bytes > SOUND_MAX_BYTES) throw err('The sound file is too big', 413)
  const audioKey = soundKeyFor(storagePath)
  // The file as it arrived (the browser's numbers are only a claim)
  const head = await deps.head(audioKey)
  if (!head) throw err('The sound file is not there', 404)
  if (head.size > SOUND_MAX_BYTES || (head.type ?? '').split(';')[0].trim().toLowerCase() !== SOUND_TYPE) {
    await deps.remove(audioKey).catch(() => {})
    throw err(head.size > SOUND_MAX_BYTES ? 'The sound file is too big' : 'The sound file is not audio/mp4', head.size > SOUND_MAX_BYTES ? 413 : 415)
  }
  if (head.size !== bytes) throw err('The sound file is not the size it should be', 400)
  const probe = cleanProbe(body.device_probe)

  row ??= await deps.db.videoByPath(userId, storagePath)
  if (row) {
    // Once: a second call (a retry, another tab) changes nothing
    if (row.audio_key || !(await deps.db.setSound(row.id, audioKey, probe))) return { video_id: row.id, already: true, queued: false }
    // The whole video is in already (its own job is queued): nothing more to start
    if (row.file_size != null) return { video_id: row.id, queued: false }
    return { video_id: row.id, queued: await queueOnce(row.id, storagePath, audioKey, deps) }
  }
  // A new upload: the row is made now. The plan's checks run as at the upload's start; the reading is
  // counted and charged when the video is in (ingest/complete), as today.
  if ((await deps.db.pendingEarly(userId)) >= MAX_PENDING_EARLY) throw err('Too many uploads at once. Wait for one to finish.', 429)
  const durationMs = positiveInt(typeof body.duration_ms === 'number' ? Math.round(body.duration_ms) : null)
  await deps.checkBeforeUpload(userId, durationMs)
  const title = typeof body.title === 'string' ? body.title.trim().slice(0, 120) || null : null
  const id = await deps.db.createEarly(userId, { storagePath, audioKey, title, durationMs, probe })
  if (!id) {
    // (made a moment ago by another call: that one queued it)
    const again = await deps.db.videoByPath(userId, storagePath)
    if (!again) throw err('Upload failed', 500)
    return { video_id: again.id, already: true, queued: false }
  }
  return { video_id: id, queued: await queueOnce(id, storagePath, audioKey, deps) }
}

async function queueOnce(videoId: string, storagePath: string, audioKey: string, deps: SoundDeps): Promise<boolean> {
  if (await deps.db.transcribeActive(videoId)) return false
  await deps.db.queueTranscribe({ video_id: videoId, storage_path: storagePath, audio_key: audioKey, transcribe_full: false })
  return true
}

// ── ingest/complete's side ────────────────────────────────────────────────────

export interface CompleteDeps {
  /** The row was made by sound-done and the video isn't finished yet */
  pending(videoId: string): Promise<boolean>
  /** The sound's transcribe job is still waiting (not started): it will find the video there */
  soundJobWaiting(videoId: string): Promise<boolean>
}

/**
 * ingest/complete found a row for this file already. Today that is always a repeated request (answered
 * with that video); a sound-first row not yet finished is finished instead. Never throws: anything wrong
 * → today's answer.
 */
export async function soundFirstPending(videoId: string, deps: CompleteDeps = realCompleteDeps()): Promise<boolean> {
  try { return await deps.pending(videoId) } catch { return false }
}

/** Whether ingest/complete queues its own upload job for a finished sound-first row */
export async function uploadJobNeeded(videoId: string, deps: CompleteDeps = realCompleteDeps()): Promise<boolean> {
  try { return !(await deps.soundJobWaiting(videoId)) } catch { return true }
}

function realCompleteDeps(): CompleteDeps {
  return {
    async pending(videoId) {
      const { default: sql } = await import('@/lib/db')
      const [r] = await sql`SELECT 1 FROM videos WHERE id = ${videoId} AND audio_key IS NOT NULL AND file_size IS NULL`
      return !!r
    },
    async soundJobWaiting(videoId) {
      const { default: sql } = await import('@/lib/db')
      const [r] = await sql`
        SELECT 1 FROM jobs WHERE type = 'transcribe' AND status = 'queued' AND payload->>'video_id' = ${videoId}
          AND payload->>'audio_key' IS NOT NULL LIMIT 1`
      return !!r
    },
  }
}

/** The row sound-done made, finished as ingest/complete makes a new one: returns [{ id }] like the INSERT */
export async function finishEarlyRow(videoId: string, v: { status: 'ready' | 'uploaded'; durationMs: number | null; title: string | null; size: number }) {
  const { default: sql } = await import('@/lib/db')
  return sql<{ id: string }[]>`
    UPDATE videos SET status = ${v.status}, duration_ms = COALESCE(${v.durationMs}, duration_ms), title = COALESCE(${v.title}, title),
      file_size = ${v.size}, error = NULL
    WHERE id = ${videoId} RETURNING id`
}

// ── The real outside world ───────────────────────────────────────────────────

const limiter = minuteLimiter(SOUND_PER_MIN)

export async function realSoundDeps(): Promise<SoundDeps> {
  const [{ default: sql }, { r2, R2_BUCKET }, s3, { getSignedUrl }, { ensureSoundSchema }] = await Promise.all([
    import('@/lib/db'), import('@/lib/r2'), import('@aws-sdk/client-s3'), import('@aws-sdk/s3-request-presigner'), import('./soundSchema'),
  ])
  await ensureSoundSchema()
  return {
    spec: process.env.DEVICE_TASKS,
    allow: limiter,
    signPut: (Key, bytes, ContentType, ttl) =>
      getSignedUrl(r2, new s3.PutObjectCommand({ Bucket: R2_BUCKET, Key, ContentType, ContentLength: bytes }), { expiresIn: ttl, signableHeaders: new Set(['content-type', 'content-length']) }),
    async head(Key) {
      try {
        const h = await r2.send(new s3.HeadObjectCommand({ Bucket: R2_BUCKET, Key }))
        return { size: h.ContentLength ?? 0, type: h.ContentType ?? null }
      } catch { return null }
    },
    async remove(Key) { await r2.send(new s3.DeleteObjectCommand({ Bucket: R2_BUCKET, Key })) },
    async checkBeforeUpload(userId, durationMs) {
      const { checkBeforeUpload } = await import('./readingUsage')
      await checkBeforeUpload(userId, durationMs)
    },
    db: {
      async videoByPath(userId, storagePath) {
        const [r] = await sql<SoundVideoRow[]>`SELECT id, storage_path, audio_key, file_size FROM videos WHERE storage_path = ${storagePath} AND user_id = ${userId} LIMIT 1`
        return r ?? null
      },
      async videoById(userId, videoId) {
        const [r] = await sql<SoundVideoRow[]>`SELECT id, storage_path, audio_key, file_size FROM videos WHERE id = ${videoId} AND user_id = ${userId}`
        return r ?? null
      },
      async pendingEarly(userId) {
        const [r] = await sql<{ n: number }[]>`
          SELECT count(*)::int AS n FROM videos WHERE user_id = ${userId} AND audio_key IS NOT NULL AND file_size IS NULL
            AND status = 'uploaded' AND created_at > now() - interval '1 day'`
        return r?.n ?? 0
      },
      async createEarly(userId, v) {
        const [r] = await sql<{ id: string }[]>`
          INSERT INTO videos (user_id, source_type, storage_path, status, duration_ms, title, role, audio_key, device_probe)
          SELECT ${userId}, 'upload', ${v.storagePath}, 'uploaded', ${v.durationMs}, ${v.title}, 'project', ${v.audioKey}, ${v.probe == null ? null : sql.json(v.probe as never)}
          WHERE NOT EXISTS (SELECT 1 FROM videos WHERE storage_path = ${v.storagePath})
          RETURNING id`
        return r?.id ?? null
      },
      async setSound(videoId, audioKey, probe) {
        const [r] = await sql`
          UPDATE videos SET audio_key = ${audioKey}, device_probe = COALESCE(${probe == null ? null : sql.json(probe as never)}, device_probe)
          WHERE id = ${videoId} AND audio_key IS NULL RETURNING id`
        return !!r
      },
      async transcribeActive(videoId) {
        const [r] = await sql`
          SELECT 1 FROM jobs WHERE type = 'transcribe' AND status IN ('queued', 'processing') AND payload->>'video_id' = ${videoId} LIMIT 1`
        return !!r
      },
      async queueTranscribe(payload) {
        await sql`INSERT INTO jobs (type, payload, status) VALUES ('transcribe', ${sql.json(payload)}, 'queued')`
      },
    },
  }
}
