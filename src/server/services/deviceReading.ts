/**
 * Sub-edit's reading made on the user's device (Job 2, stage 7): checked here before anything trusts it, then
 * kept exactly where the server reader's readings are kept, so planning (subeditPlan.ts) doesn't know or care
 * who read the clip. The device only ever sends the reading; the planner never leaves our servers.
 *
 * The checks: the reading's shape (the cast the planner reads), every number finite and in its range, times
 * inside the clip, counts within what a real clip gives, the reader's version, and that it covers the clip it
 * says it does. A reading that fails is refused with the reason (logged), nothing kept, nothing charged.
 *
 * Kept as the worker keeps one (backend subedit_job.ts subEditV2, readOnly): the cast in storage under the clip's
 * folder (a new name each time, so a planner's cached copy of an older reading is never used for a new one), the
 * people listed for the Subjects tool (writeSubjects, ported), and clips.subedit pointing at it with the choices.
 */
import type postgres from 'postgres'
import sql from '@/lib/db'
import { creditsMode, subjectsCredits, subjectsNewMs } from '@/lib/credits'
import { charge, ensureCreditsSchema, settle, sweep } from './credits'
import { ensureCharges } from './subjects'
import type { Cast } from '@/server/subedit/types'

/** Does this person's Sub-edit read on their device? SUBEDIT_READER=device: everyone; SUBEDIT_READER_USERS: these
 * accounts only (comma-separated emails: a trial on QA); else the server reads, as before */
export function readsOnDevice(email: string | null | undefined, env: Record<string, string | undefined> = process.env): boolean {
  if (env.SUBEDIT_READER === 'device') return true
  const list = (env.SUBEDIT_READER_USERS ?? '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean)
  return !!email && list.includes(email.trim().toLowerCase())
}

/** The device reader's version this server takes (subeditReader/read.ts READER) */
export const DEVICE_READER = 7
const MAX_PEOPLE_LISTED = 6
const MIN_SEEN_MS = 1000
const SUBJECT_COLORS = ['#f472b6', '#38bdf8', '#facc15', '#a78bfa', '#fb923c', '#34d399']

// What a real reading of a clip stays within (a 10-minute clip at 12 a second: 7,200 frames)
const LIMITS = { frames: 12 * 60 * 15, people: 200, perFrame: 40, cuts: 5000, voices: 20, crowd: 2 * 60 * 15, text: 60, words: 300, poses: 40 }

const num = (v: unknown, lo = -Infinity, hi = Infinity) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi
const numOrNull = (v: unknown, lo = -Infinity, hi = Infinity) => v === null || v === undefined || num(v, lo, hi)

/** Why this reading can't be used for this clip, or null when it can */
export function checkReading(cast: unknown, clip: { start_ms: number; end_ms: number }): string | null {
  if (!cast || typeof cast !== 'object') return 'not a reading'
  const c = cast as Record<string, any>
  if (c.version !== 2) return 'unknown reading format'
  if (c.reader?.kind !== 'device' || c.reader?.version !== DEVICE_READER) return `reader ${c.reader?.kind ?? '?'} ${c.reader?.version ?? '?'} is not the one this site takes`
  if (!num(c.fps, 4, 30)) return 'frame rate'
  if (!num(c.width, 16, 16384) || !num(c.height, 16, 16384)) return 'picture size'
  if (!num(c.startMs, 0) || !num(c.endMs, 0) || c.endMs <= c.startMs) return 'stretch'
  // The stretch read is the clip's (the device reads the clip it was asked to)
  if (Math.abs(c.startMs - Number(clip.start_ms)) > 100 || Math.abs(c.endMs - Number(clip.end_ms)) > 1000) return 'the reading is of another part of the video'
  const span = c.endMs - c.startMs
  if (!Array.isArray(c.frames) || c.frames.length > LIMITS.frames) return 'frames'
  // About fps frames a second (the grid), a little either way at the ends
  if (Math.abs(c.frames.length - (span / 1000) * c.fps) > c.fps * 2 + 2) return 'the frames don’t cover the clip'
  if (!Array.isArray(c.people) || c.people.length > LIMITS.people) return 'people'
  for (const p of c.people) {
    if (!p || typeof p !== 'object' || !Number.isInteger(p.id) || !num(p.seenMs, 0, span + 5000) || typeof p.alive !== 'boolean' || !num(p.bestMs, c.startMs - 1000, c.endMs + 1000)) return 'a person'
    if (!Array.isArray(p.bestBox) || p.bestBox.length !== 4 || !p.bestBox.every((v: unknown) => num(v, -0.01, 1.01))) return 'a person’s box'
    if (p.thumb !== null && p.thumb !== undefined && typeof p.thumb !== 'string') return 'a person’s picture'
  }
  const ids = new Set(c.people.map((p: { id: number }) => p.id))
  if (c.people.some((p: { id: number }, i: number) => p.id !== i)) return 'people out of order'
  let last = -Infinity
  for (const f of c.frames) {
    if (!f || typeof f !== 'object' || !num(f.t, c.startMs - 1, c.endMs + 1) || f.t < last) return 'a frame’s time'
    last = f.t
    if (!Array.isArray(f.s) || f.s.length > LIMITS.perFrame) return 'a frame’s people'
    for (const s of f.s) {
      if (!s || typeof s !== 'object' || !ids.has(s.p) || !['f', 'b', 'g'].includes(s.k)) return 'a sighting'
      if (!num(s.x, -1, 2) || !num(s.y, -1, 2) || !num(s.w, 0, 2) || !num(s.h, 0, 2)) return 'a sighting’s box'
      if (!numOrNull(s.m, 0, 100) || !numOrNull(s.q, 0, 1e9) || !numOrNull(s.a, 0, 1.0001) || !numOrNull(s.v, 0, 1e6) || !numOrNull(s.s, -100, 100)) return 'a sighting’s readings'
      if (!numOrNull(s.yw, -180, 180) || !numOrNull(s.sm, -1000, 1000) || !numOrNull(s.mw, 0, 100)) return 'a sighting’s face'
    }
    if (f.n !== undefined && !num(f.n, 0, 1000)) return 'a frame’s bodies'
    if (f.hp !== undefined && (!Array.isArray(f.hp) || f.hp.length > LIMITS.poses || !f.hp.every((r: unknown) => Array.isArray(r) && r.length === 8 && r.every(v => num(v, -10, 10))))) return 'a frame’s arms'
    if (f.tx !== undefined) {
      if (!Array.isArray(f.tx) || f.tx.length > LIMITS.text || !Array.isArray(f.ts) || f.ts.length !== f.tx.length) return 'a frame’s text'
      if (!f.tx.every((b: unknown) => Array.isArray(b) && b.length === 5 && b.every(v => num(v, 0, 1)))) return 'a text box'
      if (!f.ts.every((w: unknown) => typeof w === 'string' && w.length <= LIMITS.words)) return 'a text line'
    }
    if (f.ac !== undefined && (!Array.isArray(f.ac) || f.ac.length !== 3 || !f.ac.every((v: unknown) => num(v, 0, 1)))) return 'a frame’s focus'
  }
  if (!Array.isArray(c.cuts) || c.cuts.length > LIMITS.cuts || !c.cuts.every((t: unknown) => num(t, c.startMs - 1000, c.endMs + 1000))) return 'cuts'
  if (c.picture !== null && c.picture !== undefined && !(Array.isArray(c.picture) && c.picture.length === 4 && c.picture.every((v: unknown) => num(v, 0, 1)))) return 'black bars'
  if (!Array.isArray(c.voice) || c.voice.length !== c.frames.length || !c.voice.every((v: unknown) => num(v, 0, 1))) return 'loudness'
  if (!Array.isArray(c.voices) || c.voices.length > LIMITS.voices) return 'voices'
  for (const v of c.voices) {
    if (!v || !Number.isInteger(v.p) || (v.p !== -1 && !ids.has(v.p)) || !Array.isArray(v.like) || v.like.length > span / 100 + 10 || !v.like.every((x: unknown) => numOrNull(x, -1.01, 1.01))) return 'a voice'
  }
  if (c.crowd !== null && c.crowd !== undefined && (!Array.isArray(c.crowd) || c.crowd.length > LIMITS.crowd || !c.crowd.every((r: unknown) => Array.isArray(r) && r.length === 6 && num(r[0]) && r.slice(1).every((v: unknown) => num(v, 0, 1))))) return 'crowd'
  if (!num(c.voiceStep, 1, 10000)) return 'voice step'
  return null
}

/** A person's path for the Subjects tool: [source ms, x, y, w, h, talking 0/1] where they're seen, and the stretches they talk */
function subjectOf(cast: Cast, person: number) {
  const path: Array<[number, number, number, number, number, number]> = []
  const speaking: Array<[number, number]> = []
  let from: number | null = null
  const step = 1000 / cast.fps
  for (const f of cast.frames) {
    const s = f.s.find(q => q.p === person && q.k !== 'g')
    const talks = !!s && (s.s ?? -1) > 0
    if (s) path.push([Math.round(f.t), s.x, s.y, s.w, s.h, talks ? 1 : 0])
    if (talks && from === null) from = f.t
    if (!talks && from !== null) { speaking.push([Math.round(from), Math.round(f.t)]); from = null }
  }
  if (from !== null) speaking.push([Math.round(from), Math.round(cast.endMs + step)])
  return { path, speaking }
}

/** Someone real (alive, on screen a second or more) is in the reading: else there's nothing to frame */
export function hasPeople(cast: Cast): boolean {
  return cast.people.some(p => p.alive && p.seenMs >= MIN_SEEN_MS)
}

/** The people found (most seen first, at most 6) as the clip's subjects, replacing those not marked by shot (subedit_job.ts writeSubjects) */
async function writeSubjects(tx: postgres.TransactionSql, clipId: string, cast: Cast, from: number, to: number): Promise<number> {
  const people = cast.people.filter(p => p.alive && p.seenMs >= MIN_SEEN_MS).slice(0, MAX_PEOPLE_LISTED)
  const sourceCuts = cast.cuts.map(c => Math.round(c))
  await tx`DELETE FROM clip_subjects WHERE clip_id = ${clipId} AND shot IS NULL`
  for (const [i, p] of people.entries()) {
    const { path, speaking } = subjectOf(cast, p.id)
    const [bx, by, bw, bh] = p.bestBox
    await tx`
      INSERT INTO clip_subjects (clip_id, label, color, mark_ms, mark_x, mark_y, status, progress, path, cuts, speaking, scan_start_ms, scan_end_ms)
      VALUES (${clipId}, ${String.fromCharCode(65 + i)}, ${SUBJECT_COLORS[i % SUBJECT_COLORS.length]}, ${Math.round(p.bestMs)},
        ${Math.round((bx + bw / 2) * 10000) / 10000}, ${Math.round((by + bh / 2) * 10000) / 10000}, 'done', 100,
        ${tx.json(path as never)}, ${tx.json(sourceCuts as never)}, ${tx.json(speaking as never)}, ${from}, ${to})
    `
  }
  return people.length
}

export interface DeviceClip { id: string; user_id: string; start_ms: number; end_ms: number; ai_edit_job_id: string | null }

async function ownClip(userId: string, clipId: string): Promise<DeviceClip> {
  const [clip] = await sql<DeviceClip[]>`
    SELECT c.id, v.user_id, c.start_ms, c.end_ms, c.ai_edit_job_id FROM clips c JOIN videos v ON v.id = c.video_id WHERE c.id = ${clipId}`
  if (!clip) throw Object.assign(new Error('Clip not found'), { status: 404 })
  if (clip.user_id !== userId) throw Object.assign(new Error('Forbidden'), { status: 403 })
  return clip
}

/** What reading this clip costs, the same as the server reading it (subjects.ts subjectsPrice): 0 when free or
 * already paid for. Credits on and not agreed to (`pay`): 402 subjects_cost, the panel's usual question. */
export async function readingPrice(userId: string, clip: DeviceClip, pay: unknown): Promise<number> {
  const mode = creditsMode()
  if (mode === 'off' || clip.ai_edit_job_id) return 0
  await ensureCreditsSchema()
  await ensureCharges()
  await sweep(userId)
  const paid = await sql<{ start_ms: number; end_ms: number }[]>`
    SELECT s.start_ms, s.end_ms FROM subject_charges s JOIN credit_holds h ON h.id = s.hold_id
    WHERE s.clip_id = ${clip.id} AND h.status <> 'released'`
  const price = subjectsCredits(subjectsNewMs(Number(clip.start_ms), Number(clip.end_ms), paid))
  if (price > 0 && mode === 'on' && pay !== true) {
    throw Object.assign(new Error(`Following people in this clip costs ${price} credit${price === 1 ? '' : 's'}, once for this clip.`), { status: 402, expose: true, code: 'subjects_cost', credits: price })
  }
  return price
}

/** Asked before the device starts reading: may it, what will it cost (402 when the person must agree first), and
 * the video to read: the editing copy (the same file the server reader reads: H.264, a keyframe every half second),
 * by a signed link that answers Range requests, with its size. `copy` false: no editing copy yet (the original). */
export async function mayRead(userId: string, clipId: string, pay: unknown): Promise<{ credits: number; startMs: number; endMs: number; video: { url: string; size: number; copy: boolean } | null }> {
  const clip = await ownClip(userId, clipId)
  const credits = await readingPrice(userId, clip, pay)
  const [v] = await sql<{ storage_path: string | null; proxy_path: string | null }[]>`
    SELECT v.storage_path, to_jsonb(v)->>'proxy_path' AS proxy_path FROM clips c JOIN videos v ON v.id = c.video_id WHERE c.id = ${clipId}`
  const key = v?.proxy_path || v?.storage_path || null
  let video: { url: string; size: number; copy: boolean } | null = null
  if (key) {
    const { GetObjectCommand, HeadObjectCommand } = await import('@aws-sdk/client-s3')
    const { getSignedUrl } = await import('@aws-sdk/s3-request-presigner')
    const { r2, R2_BUCKET } = await import('@/lib/r2')
    const head = await r2.send(new HeadObjectCommand({ Bucket: R2_BUCKET, Key: key })).catch(() => null)
    if (head?.ContentLength) {
      // (3 hours: a long clip read on a slow laptop still finishes with the same link)
      const url = await getSignedUrl(r2, new GetObjectCommand({ Bucket: R2_BUCKET, Key: key }), { expiresIn: 3 * 3600 })
      video = { url, size: head.ContentLength, copy: !!v?.proxy_path }
    }
  }
  return { credits, startMs: Number(clip.start_ms), endMs: Number(clip.end_ms), video }
}

export type PutObject = (key: string, body: string) => Promise<void>
export type DeleteObject = (key: string) => Promise<void>

async function r2Put(key: string, body: string): Promise<void> {
  const { PutObjectCommand } = await import('@aws-sdk/client-s3')
  const { r2, R2_BUCKET } = await import('@/lib/r2')
  await r2.send(new PutObjectCommand({ Bucket: R2_BUCKET, Key: key, Body: body, ContentType: 'application/json' }))
}

async function r2Delete(key: string): Promise<void> {
  const { DeleteObjectCommand } = await import('@aws-sdk/client-s3')
  const { r2, R2_BUCKET } = await import('@/lib/r2')
  await r2.send(new DeleteObjectCommand({ Bucket: R2_BUCKET, Key: key }))
}

/**
 * The device's reading, checked and kept (and charged as the server's reading would be). Throws 400 with the reason
 * when it fails a check, 422 when nobody real is in it (the server reader's 'No people could be found').
 */
export async function keepDeviceReading(userId: string, clipId: string, cast: unknown, pay: unknown,
  io: { put: PutObject; remove: DeleteObject } = { put: r2Put, remove: r2Delete }): Promise<{ people: number; key: string }> {
  const clip = await ownClip(userId, clipId)
  const why = checkReading(cast, clip)
  if (why) {
    console.warn(`[subedit] device reading refused for clip ${clipId}: ${why}`)
    throw Object.assign(new Error(`This reading can’t be used (${why}). Try Sub-edit again.`), { status: 400, expose: true, code: 'reading_refused' })
  }
  const reading = cast as Cast
  if (!hasPeople(reading)) throw Object.assign(new Error('No people could be found in this clip.'), { status: 422, expose: true, code: 'no_people' })
  const price = await readingPrice(userId, clip, pay)
  const key = `subedit/${clipId}/cast-${Date.now().toString(36)}.json`
  await io.put(key, JSON.stringify(reading))
  const [before] = await sql<{ subedit: { cast?: string } | null }[]>`SELECT subedit FROM clips WHERE id = ${clipId}`
  const people = await sql.begin(async tx => {
    if (price > 0) {
      const hold = await charge(userId, { amount: price, refType: 'subjects', refId: clipId }, tx)
      if (hold) {
        await tx`INSERT INTO subject_charges (clip_id, hold_id, start_ms, end_ms) VALUES (${clipId}, ${hold.id}, ${Number(clip.start_ms)}, ${Number(clip.end_ms)})`
        // (nothing left to happen: the reading is here, so the credits are taken now, not held for a job)
        await settle(hold.id, tx)
      }
    }
    const listed = await writeSubjects(tx, clipId, reading, Number(clip.start_ms), Number(clip.end_ms))
    await tx`
      UPDATE clips SET subedit = jsonb_build_object(
        'options', COALESCE(subedit->'options', '{}'::jsonb), 'cast', ${key}::text, 'reader', ${DEVICE_READER}::int, 'plannedAt', ${new Date().toISOString()}::text, 'readOn', 'device'
      ) WHERE id = ${clipId}`
    return listed
  })
  // The reading it replaces, if it was this clip's own (best effort: a leftover file costs nothing to plan with)
  const old = before?.subedit?.cast
  if (typeof old === 'string' && old !== key && old.startsWith(`subedit/${clipId}/`)) await io.remove(old).catch(() => {})
  console.log(`[subedit] clip ${clipId}: read on the device, ${reading.people.length} people (${people} listed)`)
  // The trial (SUBEDIT_SHADOW=on, QA): the worker reads the same clip with the server reader and keeps it beside this
  // one, to be scored against it (backend subedit_job.ts readShadow); nothing the person sees changes, nothing charged
  if (process.env.SUBEDIT_SHADOW === 'on') {
    await sql`INSERT INTO jobs (type, payload, status) VALUES ('track_subjects', ${sql.json({ clip_id: clipId, start_ms: Number(clip.start_ms), end_ms: Number(clip.end_ms), shadow_of: key, user_id: userId } as never)}, 'queued')`
      .catch(e => console.warn('[subedit] shadow reading not queued:', e instanceof Error ? e.message : e))
  }
  return { people, key }
}

// At most this many readings sent by one person in ten minutes (a reading takes the device minutes; more is a fault)
const SENDS = 30, WINDOW_MS = 10 * 60_000
const sends = new Map<string, number[]>()
export function maySend(userId: string, now = Date.now()): boolean {
  const recent = (sends.get(userId) ?? []).filter(t => now - t < WINDOW_MS)
  if (recent.length >= SENDS) { sends.set(userId, recent); return false }
  recent.push(now)
  sends.set(userId, recent)
  if (sends.size > 10_000) sends.delete(sends.keys().next().value!)
  return true
}

// ── Make my clips read on the device (stage 9) ────────────────────────────────────
// The worker asks (a row in device_readings: backend jobs/device_reading.ts) and waits; the person's open page lists
// what's waiting for its video (which also tells the worker the page is there), reads each clip on the device and
// sends the reading here; it's checked as above and kept in storage for the worker to plan from.

let requestsReady: Promise<void> | null = null
function ensureRequests(): Promise<void> {
  requestsReady ??= (async () => {
    await sql`
      CREATE TABLE IF NOT EXISTS device_readings (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        ai_edit_job_id UUID,
        video_id UUID NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
        start_ms INTEGER NOT NULL,
        end_ms INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'waiting',
        progress REAL NOT NULL DEFAULT 0,
        cast_key TEXT,
        error TEXT,
        seen_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
    await sql`CREATE INDEX IF NOT EXISTS device_readings_video_idx ON device_readings (video_id, status)`
  })().catch(e => { requestsReady = null; throw e })
  return requestsReady
}

export interface WaitingReading { id: string; startMs: number; endMs: number; video: { url: string; size: number } }

/** The clips of this video waiting to be read on the device (marks them seen: the worker keeps waiting) */
export async function waitingReadings(userId: string, videoId: string): Promise<WaitingReading[]> {
  const [v] = await sql<{ user_id: string; storage_path: string | null; proxy_path: string | null }[]>`
    SELECT user_id, storage_path, to_jsonb(videos)->>'proxy_path' AS proxy_path FROM videos WHERE id = ${videoId}`
  if (!v) throw Object.assign(new Error('Video not found'), { status: 404 })
  if (v.user_id !== userId) throw Object.assign(new Error('Forbidden'), { status: 403 })
  await ensureRequests()
  const rows = await sql<{ id: string; start_ms: number; end_ms: number }[]>`
    UPDATE device_readings SET seen_at = now() WHERE video_id = ${videoId} AND status IN ('waiting', 'reading')
    RETURNING id, start_ms, end_ms`
  if (!rows.length) return []
  const key = v.proxy_path || v.storage_path
  if (!key) return []
  const { GetObjectCommand, HeadObjectCommand } = await import('@aws-sdk/client-s3')
  const { getSignedUrl } = await import('@aws-sdk/s3-request-presigner')
  const { r2, R2_BUCKET } = await import('@/lib/r2')
  const head = await r2.send(new HeadObjectCommand({ Bucket: R2_BUCKET, Key: key })).catch(() => null)
  if (!head?.ContentLength) return []
  const url = await getSignedUrl(r2, new GetObjectCommand({ Bucket: R2_BUCKET, Key: key }), { expiresIn: 3 * 3600 })
  return rows.sort((a, b) => a.start_ms - b.start_ms).map(r => ({ id: r.id, startMs: Number(r.start_ms), endMs: Number(r.end_ms), video: { url, size: head.ContentLength! } }))
}

/** The page's word on one waiting reading: progress, the reading itself (checked, kept), or that it couldn't */
export async function answerReading(userId: string, id: string, body: { progress?: unknown; cast?: unknown; failed?: unknown },
  put: PutObject = r2Put): Promise<{ ok: true }> {
  await ensureRequests()
  const [r] = await sql<{ status: string; start_ms: number; end_ms: number; user_id: string }[]>`
    SELECT d.status, d.start_ms, d.end_ms, v.user_id FROM device_readings d JOIN videos v ON v.id = d.video_id WHERE d.id = ${id}`
  if (!r) throw Object.assign(new Error('Not found'), { status: 404 })
  if (r.user_id !== userId) throw Object.assign(new Error('Forbidden'), { status: 403 })
  if (r.status !== 'waiting' && r.status !== 'reading') throw Object.assign(new Error('This clip isn’t waiting to be read any more.'), { status: 409, expose: true })
  if (body.cast !== undefined) {
    const why = checkReading(body.cast, { start_ms: r.start_ms, end_ms: r.end_ms })
    if (why) {
      console.warn(`[subedit] device reading ${id} refused: ${why}`)
      await sql`UPDATE device_readings SET status = 'failed', error = ${`refused: ${why}`} WHERE id = ${id}`
      throw Object.assign(new Error(`This reading can’t be used (${why}).`), { status: 400, expose: true, code: 'reading_refused' })
    }
    const key = `subedit/device-readings/${id}.json`
    await put(key, JSON.stringify(body.cast))
    await sql`UPDATE device_readings SET status = 'done', cast_key = ${key}, progress = 1, seen_at = now() WHERE id = ${id} AND status IN ('waiting', 'reading')`
    return { ok: true }
  }
  if (typeof body.failed === 'string') {
    await sql`UPDATE device_readings SET status = 'failed', error = ${body.failed.slice(0, 300)} WHERE id = ${id}`
    return { ok: true }
  }
  const p = typeof body.progress === 'number' && Number.isFinite(body.progress) ? Math.max(0, Math.min(1, body.progress)) : 0
  await sql`UPDATE device_readings SET status = 'reading', progress = ${p}, seen_at = now() WHERE id = ${id}`
  return { ok: true }
}
