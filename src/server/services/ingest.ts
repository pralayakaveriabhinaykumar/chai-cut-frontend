import {
  PutObjectCommand, HeadObjectCommand, DeleteObjectCommand, CreateMultipartUploadCommand, UploadPartCommand,
  CompleteMultipartUploadCommand, ListPartsCommand, AbortMultipartUploadCommand,
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import type postgres from 'postgres'
import { r2, R2_BUCKET } from '@/lib/r2'
import sql from '@/lib/db'
import { lockFor } from './credits'
import { measureStored, trueLength } from './measure'
import { finishEarlyRow, soundFirstPending, soundKeyFor, uploadJobNeeded } from './soundFirst'
import { uploadEvent } from './jobEvents'
import { ACCEPTED_VIDEO_EXTENSIONS, UPLOAD_VIDEO_EXTENSIONS, UPLOAD_FORMATS_TEXT, needsConversion, VOICE_EXTENSIONS, isVoiceFile, notAVideoMessage } from '@chai-cut/shared'
import { REEL_MAX_BYTES, checkReelFile, isReelKey, ownsUploadKey, reelTemplatesOn, reelUploadKey } from '@/lib/reelTemplateRules'
import { mustBeOn } from '@/server/switches'

const err = (message: string, status: number) => Object.assign(new Error(message), { status })

// ── Import from a link ────────────────────────────────────────────────────────
// Google Drive and Dropbox share links download fine from our servers. YouTube and other sites
// need yt-dlp from a home internet connection (they block data-centre IPs), so they're not
// offered yet.

export type LinkSource = 'gdrive' | 'dropbox'

export function linkSourceOf(url: URL): LinkSource | 'youtube' | null {
  const host = url.hostname.toLowerCase().replace(/^www\./, '')
  if (host === 'drive.google.com' || host === 'docs.google.com' || host === 'drive.usercontent.google.com') return 'gdrive'
  if (host === 'dropbox.com' || host.endsWith('.dropbox.com') || host === 'db.tt') return 'dropbox'
  if (host === 'youtu.be' || host === 'youtube.com' || host.endsWith('.youtube.com')) return 'youtube'
  return null
}

export async function ingestLink(userId: string, rawUrl: string) {
  await mustBeOn('link_import')
  let url: URL
  try { url = new URL(rawUrl) } catch {
    throw err('Please paste a valid link.', 400)
  }
  const source = linkSourceOf(url)
  if (source === 'youtube') {
    throw err('YouTube links can’t be imported. Upload the video file, or paste a Google Drive or Dropbox link.', 400)
  }
  if (!source) {
    throw err('Paste a Google Drive or Dropbox link to a video file, or upload the file.', 400)
  }
  if (source === 'gdrive' && /\/(drive\/)?folders\//.test(url.pathname)) {
    throw err('That\'s a folder link. Open the video in Google Drive and copy its own link.', 400)
  }

  const { getUserPlan } = await import('./quota')
  const { checkStorage, ensureStorageSchema, linkTooBigMessage } = await import('./storage')
  const { checkBeforeUpload, recordReading } = await import('./readingUsage')
  const { creditsMode } = await import('@/lib/credits')
  const { PLANS } = await import('@/lib/plans')
  // The size isn't known until the download: refused only when the storage is already full; the download then
  // stops at what is free (or the plan's one-file limit, the smaller)
  const free = await checkStorage(userId, 0)
  await checkBeforeUpload(userId, null)
  const planKey = await getUserPlan(userId)
  const plan = PLANS[planKey]
  await ensureStorageSchema()
  await ensureLinkColumns()
  // Credits on: the reading's price is asked once the file is in and its length known (user, 2026-11-19:
  // a file upload asks first, a Drive link used to be charged without asking). The worker stops at
  // 'awaiting_ok'; continueLinkImport charges it and queues it. Otherwise counted now, as before.
  const ask = creditsMode() === 'on'

  const [video] = await sql`
    INSERT INTO videos (user_id, source_type, source_url, status, ask_ok)
    VALUES (${userId}, 'link', ${url.toString()}, 'uploaded', ${ask})
    RETURNING id
  `
  if (!video) throw err('Failed to create video record', 500)
  if (!ask) await recordReading(userId, video.id, null)

  // Every link import needs this job: it downloads the file (on every plan). Captions are not
  // made here: they cost money, so they're made when someone asks (captions switched on in the
  // editor, Make my clips, Best moments, Ask AI).
  // max_bytes: the worker stops downloads bigger than the plan allows: its one-file limit, or what is free of
  // its storage when that is less (too_big_message: what it then says; an older worker says the plan's limit)
  const byStorage = free < plan.maxFileSizeBytes
  const maxBytes = Math.min(plan.maxFileSizeBytes, free)
  const payload = { video_id: video.id, storage_path: '', link_source: source, max_bytes: maxBytes, too_big_message: linkTooBigMessage(planKey, maxBytes, byStorage), transcribe_full: false }
  await sql`INSERT INTO jobs (type, payload, status) VALUES ('transcribe', ${sql.json(payload)}, 'queued')`

  return { video_id: video.id }
}

/** The link import's columns (the worker's index.ts adds them too): made once per process */
let linkColumns: Promise<void> | null = null
function ensureLinkColumns(): Promise<void> {
  linkColumns ??= sql`ALTER TABLE videos ADD COLUMN IF NOT EXISTS ask_ok BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS download_bytes BIGINT, ADD COLUMN IF NOT EXISTS download_total BIGINT`
    .then(() => undefined).catch(e => { linkColumns = null; throw e })
  return linkColumns
}

/** A link import waiting for the OK (status 'awaiting_ok'): what reading it costs, as a file upload is asked */
export async function linkImportPrice(userId: string, videoId: string) {
  const [v] = await sql<{ status: string; duration_ms: number | null }[]>`SELECT status, duration_ms FROM videos WHERE id = ${videoId} AND user_id = ${userId}`
  if (!v) throw err('Not found', 404)
  const { readingPrice } = await import('./readingUsage')
  return { status: v.status, ...(await readingPrice(userId, v.duration_ms)) }
}

/**
 * "Continue" on a link import waiting for the OK: checked as an upload of that length is (uploads, hours,
 * credits), charged, and queued like an uploaded file (the worker marks it ready, makes its editing copy,
 * starts its reading). Once only: a second Continue finds it no longer waiting. Cancel deletes the video.
 */
export async function continueLinkImport(userId: string, videoId: string): Promise<{ ok: true }> {
  const [v] = await sql<{ status: string; duration_ms: number | null; storage_path: string | null }[]>`
    SELECT status, duration_ms, storage_path FROM videos WHERE id = ${videoId} AND user_id = ${userId}`
  if (!v) throw err('Not found', 404)
  if (v.status !== 'awaiting_ok' || !v.storage_path) throw Object.assign(err('This video isn\'t waiting for an OK any more.', 409), { expose: true })
  const { checkBeforeUpload, recordReading } = await import('./readingUsage')
  // (its file is in: checked with its real size, beside the rest; the user can Cancel it, which deletes it)
  const { checkStorage, ensureStorageSchema } = await import('./storage')
  await ensureStorageSchema()
  const [sized] = await sql<{ bytes: string | null }[]>`SELECT COALESCE(file_size, download_total) AS bytes FROM videos WHERE id = ${videoId}`
  await checkStorage(userId, Number(sized?.bytes ?? 0), videoId)
  await checkBeforeUpload(userId, v.duration_ms)
  const [taken] = await sql`UPDATE videos SET status = 'uploaded', ask_ok = false WHERE id = ${videoId} AND status = 'awaiting_ok' RETURNING id`
  if (!taken) throw Object.assign(err('This video isn\'t waiting for an OK any more.', 409), { expose: true })
  try {
    await recordReading(userId, videoId, v.duration_ms)
  } catch (e) {
    // (credits spent elsewhere in between: still waiting, the reason shown)
    await sql`UPDATE videos SET status = 'awaiting_ok', ask_ok = true WHERE id = ${videoId}`
    throw e
  }
  const payload = { video_id: videoId, storage_path: v.storage_path, transcribe_full: false }
  await sql`INSERT INTO jobs (type, payload, status) VALUES ('transcribe', ${sql.json(payload)}, 'queued')`
  return { ok: true }
}

// ── Direct upload to R2 (browser → R2, resumable) ─────────────────────────────
// The browser (Uppy) asks us to sign each S3 request of its upload. A new upload gets its key
// here, after the plan checks; every later request must be for one of this user's own uploads.

export interface SignUploadRequest {
  method: 'PUT' | 'POST' | 'GET' | 'DELETE'
  key: string
  uploadId?: string
  partNumber?: number
  /** Several parts signed in one go (PUT): up to 100 part numbers */
  partNumbers?: number[]
  /** The file being uploaded — needed to start an upload (duration_ms when the browser could read it) */
  file?: { name: string; size: number; type?: string; duration_ms?: number }
  /** B-roll uploaded in the editor: saved as an asset (not on the dashboard, not counted as a video) */
  asset?: boolean
  /** Sent from the Pro edit chat, which also takes a sound file: somebody's voiceover */
  voice?: boolean
  /** A downloaded reel for "Use template" (spec 014): its own folder, never one of the user's videos (no quota, storage or reading) */
  template?: boolean
}

const UPLOAD_URL_TTL_S = 3600

/**
 * The stored file's ending. A main video may be any video (user, 2026-12-02): a listed format, or a file the
 * browser calls a video whatever its name ends in — the worker turns anything but MP4 / MOV / M4V / WebM
 * into an MP4 first (jobs/normalise.ts). B-roll goes into the clip at once, so it must play as it is.
 */
export function uploadExtension(filename: string, type?: string, asset = false, voice = false) {
  const raw = filename.includes('.') ? (filename.split('.').pop() ?? '').toLowerCase() : ''
  const ext = '.' + raw
  if (ACCEPTED_VIDEO_EXTENSIONS.includes(ext as never)) return ext
  if (asset) throw err('B-roll must be an MP4, MOV, M4V or WebM video.', 415)
  if (UPLOAD_VIDEO_EXTENSIONS.includes(ext as never)) return ext
  // (a sound file only where a voiceover may be sent; one with a name we do not list is told by its type)
  if (voice && !asset && isVoiceFile(filename, type)) return VOICE_EXTENSIONS.includes(ext) ? ext : '.m4a'
  const notVideo = notAVideoMessage(filename)
  if (notVideo) throw err(notVideo, 415)
  if (typeof type === 'string' && type.toLowerCase().startsWith('video/')) return /^[a-z0-9]{1,8}$/.test(raw) ? ext : '.video'
  throw err(`That file isn't a video we can read. Please upload a video file (${UPLOAD_FORMATS_TEXT}).`, 415)
}

export async function signUploadRequest(userId: string, r: SignUploadRequest): Promise<{ url: string; key?: string; headers?: Record<string, string> } | { urls: Record<string, string> }> {
  const startsUpload = !r.uploadId && (r.method === 'POST' || r.method === 'PUT')
  if (startsUpload) {
    await mustBeOn('upload')
    if (!r.file?.name || !(r.file.size > 0)) throw err('File details missing', 400)
    if (r.template === true) return signReelUpload(userId, r.method, r.file)
    const { proVoiceoverOn } = await import('./proEdit'), { mayProEdit } = await import('./proEditAccess')
    const ext = uploadExtension(r.file.name, r.file.type, r.asset === true, r.voice === true && proVoiceoverOn() && await mayProEdit(userId))
    const { checkFileSizeQuota, checkBrollSize } = await import('./quota')
    if (r.asset === true) {
      await checkBrollSize(userId, r.file.size)
    } else {
      await checkFileSizeQuota(userId, r.file.size)
      const { checkStorage } = await import('./storage')
      await checkStorage(userId, r.file.size)
      const { checkBeforeUpload } = await import('./readingUsage')
      await checkBeforeUpload(userId, typeof r.file.duration_ms === 'number' ? r.file.duration_ms : null, r.file.size)
    }
    const key = `raw/${userId}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}${ext}`
    const contentType = r.file.type || 'video/mp4'
    const command = r.method === 'POST'
      ? new CreateMultipartUploadCommand({ Bucket: R2_BUCKET, Key: key, ContentType: contentType })
      : new PutObjectCommand({ Bucket: R2_BUCKET, Key: key, ContentType: contentType })
    const url = await getSignedUrl(r2, command, { expiresIn: UPLOAD_URL_TTL_S })
    uploadEvent('start', { key, bytes: r.file.size, asset: r.asset === true }) // spec 015 timing (JOB_EVENTS; never throws)
    return { url, key, headers: { 'Content-Type': contentType } }
  }

  // Everything else continues an upload: only ever one of this user's own
  if (!ownsUploadKey(userId, r.key)) throw err('Not your upload', 403)
  const Key = r.key
  if (r.uploadId) {
    const UploadId = r.uploadId
    if (r.method === 'PUT' && Array.isArray(r.partNumbers)) {
      // A batch of parts at once (the uploader asks ahead: one request instead of one per part)
      const nums = r.partNumbers.map(Number)
      if (!nums.length || nums.length > 100 || nums.some(n => !Number.isInteger(n) || n < 1 || n > 10000)) throw err('Invalid part numbers', 400)
      const urls: Record<string, string> = {}
      await Promise.all(nums.map(async PartNumber => {
        urls[PartNumber] = await getSignedUrl(r2, new UploadPartCommand({ Bucket: R2_BUCKET, Key, UploadId, PartNumber }), { expiresIn: UPLOAD_URL_TTL_S })
      }))
      return { urls }
    }
    if (r.method === 'PUT') {
      const PartNumber = Number(r.partNumber)
      if (!Number.isInteger(PartNumber) || PartNumber < 1 || PartNumber > 10000) throw err('Invalid part number', 400)
      return { url: await getSignedUrl(r2, new UploadPartCommand({ Bucket: R2_BUCKET, Key, UploadId, PartNumber }), { expiresIn: UPLOAD_URL_TTL_S }) }
    }
    if (r.method === 'GET') return { url: await getSignedUrl(r2, new ListPartsCommand({ Bucket: R2_BUCKET, Key, UploadId }), { expiresIn: UPLOAD_URL_TTL_S }) }
    if (r.method === 'POST') return { url: await getSignedUrl(r2, new CompleteMultipartUploadCommand({ Bucket: R2_BUCKET, Key, UploadId }), { expiresIn: UPLOAD_URL_TTL_S }) }
    if (r.method === 'DELETE') return { url: await getSignedUrl(r2, new AbortMultipartUploadCommand({ Bucket: R2_BUCKET, Key, UploadId }), { expiresIn: UPLOAD_URL_TTL_S }) }
  }
  if (r.method === 'DELETE') {
    // Only a finished upload that was never turned into a video (e.g. cancelled at the last
    // step) — never the file behind one of the user's videos
    const [inUse] = await sql`SELECT 1 FROM videos WHERE storage_path = ${Key} LIMIT 1`
    if (inUse) throw err('That upload belongs to a video; delete the video instead.', 409)
    // (a reel: never one a template still needs; delete the template instead)
    if (isReelKey(Key)) {
      const [table] = await sql<{ t: string | null }[]>`SELECT to_regclass('reel_templates')::text AS t`
      const [needed] = table?.t ? await sql`SELECT 1 FROM reel_templates WHERE source_key = ${Key} LIMIT 1` : []
      if (needed) throw err('That reel is being used for a template; delete the template instead.', 409)
    }
    return { url: await getSignedUrl(r2, new DeleteObjectCommand({ Bucket: R2_BUCKET, Key }), { expiresIn: UPLOAD_URL_TTL_S }) }
  }
  throw err('Unsupported upload request', 400)
}

/** A new reel upload (spec 014): behind its switch, checked as a reel, stored in its folder (REEL_FOLDER/<user id>/). The storage,
 *  quota and reading checks are skipped: a reel is not one of the user's videos (FR-03) */
async function signReelUpload(userId: string, method: SignUploadRequest['method'], file: NonNullable<SignUploadRequest['file']>) {
  if (!reelTemplatesOn()) throw err('Not found', 404)
  const problem = checkReelFile(file)
  if (problem) throw err(problem, file.size > REEL_MAX_BYTES ? 413 : 415)
  const key = reelUploadKey(userId, uploadExtension(file.name, file.type), Date.now(), crypto.randomUUID().slice(0, 8))
  const contentType = file.type || 'video/mp4'
  const command = method === 'POST'
    ? new CreateMultipartUploadCommand({ Bucket: R2_BUCKET, Key: key, ContentType: contentType })
    : new PutObjectCommand({ Bucket: R2_BUCKET, Key: key, ContentType: contentType })
  const url = await getSignedUrl(r2, command, { expiresIn: UPLOAD_URL_TTL_S })
  return { url, key, headers: { 'Content-Type': contentType } }
}

// Uploads used to go through two older routes (/api/ingest/upload, which held the whole file in
// server memory, and /api/ingest/signed-url, a single PUT capped at 5 GB). Both were replaced by
// the resumable upload above (useVideoUpload + signUploadRequest) and removed.

/** `asset`: B-roll uploaded in the editor — kept off the dashboard and out of the plan's video count */
export async function completeUpload(userId: string, storagePath: string, durationMs?: number, title?: string, asset = false, /** Uploaded inside a Pro edit: proEditFolders.ts */ proEdit = false) {
  // Only a file this user uploaded (it could otherwise claim someone else's upload)
  if (!storagePath.startsWith(`raw/${userId}/`) || storagePath.includes('..')) throw err('Not your upload', 403)
  // Already turned into a video (e.g. the reply was lost and the browser asked again): answer
  // with that video instead of making a second one that shares its file
  const madeBefore = async (db: postgres.Sql | postgres.TransactionSql = sql) =>
    (await db<{ id: string }[]>`SELECT id FROM videos WHERE storage_path = ${storagePath} AND user_id = ${userId} LIMIT 1`)[0]
  const existing = await madeBefore()
  // Sound first (spec 015, soundFirst.ts): a row made when the sound arrived is finished below like a new one
  const early = existing && await soundFirstPending(existing.id as string) ? existing.id as string : null
  if (existing && !early) {
    // (spec 015, CLIPS_BEFORE_UPLOAD=on: a repeat finish also lets waiting Make my clips runs go on; off: nothing)
    await (await import('./clipsEarly')).resumeParkedClips(existing.id as string)
    return { video_id: existing.id as string }
  }
  let size = 0
  try {
    const head = await r2.send(new HeadObjectCommand({ Bucket: R2_BUCKET, Key: storagePath }))
    size = head.ContentLength ?? 0
  } catch {
    throw err('Your upload couldn\'t be verified — please try uploading again.', 404)
  }

  // Its real kind and length, read from the file itself: what it is counted and charged at, whatever was said.
  // (storage not answering just now: as it was said)
  const measured = asset ? null : await measureStored(storagePath, size).catch(e => { console.warn('[ingest] could not measure an upload:', (e as Error).message); return null })
  const saidMs = durationMs
  if (measured) durationMs = trueLength(measured, durationMs ?? null) ?? undefined

  // Check the file as it actually arrived (the size the browser reported could be wrong), and the
  // storage again (it was checked when the upload started, which may be a while ago: another upload may have finished since)
  const { checkFileSizeQuota, checkBrollSize } = await import('./quota')
  const { checkStorage, ensureStorageSchema } = await import('./storage')
  const { checkBeforeUpload, recordReading } = await import('./readingUsage')
  try {
    if (measured?.kind === 'other') throw Object.assign(err(`This file isn't a video: it's ${measured.what}. Please upload the video itself.`, 415), { expose: true })
    if (asset) {
      await checkBrollSize(userId, size)
    } else {
      await checkFileSizeQuota(userId, size)
      await checkStorage(userId, size)
      await checkBeforeUpload(userId, durationMs ?? null, size, saidMs)
    }
  } catch (e) {
    // (finished twice at once: the other one made the video, and may have used the last credits. Its file stays)
    const other = early ? undefined : await madeBefore()
    if (other) return { video_id: other.id }
    await r2.send(new DeleteObjectCommand({ Bucket: R2_BUCKET, Key: storagePath })).catch(() => {})
    throw e
  }

  await ensureStorageSchema()
  // A format the worker turns into an MP4 first (AVI, WMV, MTS…): not opened until that's done — the worker's
  // upload job marks it ready (the dashboard shows "Preparing your video" meanwhile)
  // One whose length only the worker can find waits the same way: opened without it, Make my clips would offer one clip
  const preparing = !asset && (needsConversion(storagePath) || measured?.kind === 'unknown')
  const [video] = early ? await finishEarlyRow(early, { status: preparing ? 'uploaded' : 'ready', durationMs: durationMs ?? null, title: title?.trim().slice(0, 120) || null, size }) : await sql.begin(async tx => {
    // (one at a time per file: of two finishes at once the second finds the first's video)
    await lockFor(tx, `upload:${storagePath}`)
    if (await madeBefore(tx)) return []
    return tx`
    INSERT INTO videos (user_id, source_type, storage_path, status, duration_ms, title, role, file_size, pro_edit_upload)
    VALUES (${userId}, 'upload', ${storagePath}, ${preparing ? 'uploaded' : 'ready'}, ${durationMs ?? null}, ${title?.trim().slice(0, 120) || null},
      ${asset ? 'asset' : 'project'}, ${size}, ${proEdit && !asset})
    RETURNING id
  `
  })
  const other = video || early ? undefined : await madeBefore()
  if (other) return { video_id: other.id }
  if (!video) throw err('Failed to create video record', 500)
  if (!asset) {
    // Counted now, whatever is done with the video after. Credits spent between the check above and
    // here: the upload is taken back, as if the check had said so.
    try {
      await recordReading(userId, video.id, durationMs ?? null, size, saidMs)
    } catch (e) {
      await sql`DELETE FROM videos WHERE id = ${video.id}`
      await r2.send(new DeleteObjectCommand({ Bucket: R2_BUCKET, Key: storagePath })).catch(() => {})
      throw e
    }
  }

  // Every upload gets a worker job: it fills in the length when the browser couldn't read it
  // (e.g. MKV or iPhone HEVC files). No captions here: they're made when someone asks for them
  // (captions switched on in the editor, Make my clips, Best moments, Ask AI)
  const payload = { video_id: video.id, storage_path: storagePath, transcribe_full: false, ...(early ? { audio_key: soundKeyFor(storagePath) } : {}) }
  if (!early || preparing || await uploadJobNeeded(early)) await sql`INSERT INTO jobs (type, payload, status) VALUES ('transcribe', ${sql.json(payload)}, 'queued')`
  // (spec 015, CLIPS_BEFORE_UPLOAD=on: Make my clips runs that started on the words and wait for this file go on; off: nothing).
  // After finishEarlyRow above: only a 'ready' row lets them go on
  await (await import('./clipsEarly')).resumeParkedClips(video.id as string)
  // The balance after this upload's reading was paid for, for the header at once (user, 2026-11-18). Only
  // ever extra: the upload is done whatever this does
  const { creditsNow } = await import('./credits')
  const credits = asset ? undefined : await creditsNow(userId).catch(() => undefined)
  uploadEvent('end', { videoId: video.id, key: storagePath, bytes: size, asset }) // spec 015 timing (JOB_EVENTS; never throws)
  return { video_id: video.id, ...(credits !== undefined ? { credits } : {}) }
}
