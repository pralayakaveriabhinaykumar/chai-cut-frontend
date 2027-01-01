import crypto from 'node:crypto'
import {
  AbortMultipartUploadCommand, CompleteMultipartUploadCommand, HeadObjectCommand, CreateMultipartUploadCommand, UploadPartCommand,
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { r2, R2_BUCKET } from '@/lib/r2'
import { uploadExtension, completeUpload } from '@/server/services/ingest'
import { readingPrice } from '@/server/services/readingUsage'
import { mustBeOn } from '@/server/switches'

/**
 * Uploading a video from the phone (plan stage 3). The file goes straight from the phone to storage (R2) in parts, as
 * the website's uploads do; the backend only starts the upload, signs each part's address, and finishes it. Parts make
 * it resumable: the phone keeps which parts are done, and after a dropped connection or a restarted app carries on
 * from the next one. The website's checks apply at the start (file size, storage, plan, credits) and again at the end
 * (completeUpload: the file's real size, then the video and its reading).
 */

const MB = 1024 * 1024
/** Storage's limits for one multipart upload: parts of 5 MB+ (but the last), at most 10,000 */
const MIN_PART = 16 * MB
const MAX_PARTS = 10_000
/** A day: a large video on a slow connection, sent while the phone sleeps, must not find its addresses ended */
const URL_TTL_S = 24 * 3600

const err = (message: string, status: number, code?: string) => Object.assign(new Error(message), { status, code, expose: true })

/** Part size for a file: 16 MB, larger only when the file would need more than 10,000 parts */
export function partSizeFor(size: number): number {
  const need = Math.ceil(size / MAX_PARTS)
  return Math.max(MIN_PART, Math.ceil(need / MB) * MB)
}

/** An upload key belongs to the account (as the website's ingest checks): raw/<userId>/… */
export function ownKey(userId: string, key: string): boolean {
  return key.startsWith(`raw/${userId}/`) && !key.includes('..')
}

export interface FileInfo { name: string; size: number; type?: string; durationMs?: number | null }

/** Can this file be uploaded, and what does reading it cost — said in plain words, nothing about buying */
export async function priceFor(userId: string, f: { size: number; durationMs?: number | null }) {
  const p = await readingPrice(userId, f.durationMs ?? null, f.size)
  if (!p.on) return { on: false, credits: null, balance: null, uploadsLeft: null, msLeft: null, overMs: null, limitedBy: null, durationMs: f.durationMs ?? null, canUpload: true, reason: null }
  const minutes = (ms: number) => Math.max(1, Math.floor(ms / 60_000))
  const reason = p.uploadsLeft === 0 ? 'You have no uploads left on your plan.'
    : p.overMs > 0 && p.limitedBy === 'plan' ? `This video is longer than the ${minutes(p.msLeft)} min of video left on your plan.`
      : p.overMs > 0 ? 'This video goes past today’s limit. It comes back at midnight.'
        : p.credits > p.balance ? `Reading it needs ${p.credits} credits and you have ${p.balance}.`
          : null
  return {
    on: true, credits: p.credits, balance: p.balance, uploadsLeft: p.uploadsLeft, msLeft: p.msLeft, overMs: p.overMs,
    limitedBy: p.limitedBy, durationMs: p.durationMs, canUpload: !reason, reason,
  }
}

/** Starts an upload after the website's checks: its key, the storage upload id, and how to split the file */
export async function startUpload(userId: string, f: FileInfo) {
  await mustBeOn('upload')
  if (!(f.size > 0)) throw err('This file is empty.', 400, 'bad_request')
  const ext = uploadExtension(f.name, f.type, false)
  const { checkFileSizeQuota } = await import('@/server/services/quota')
  const { checkStorage } = await import('@/server/services/storage')
  const { checkBeforeUpload } = await import('@/server/services/readingUsage')
  await checkFileSizeQuota(userId, f.size)
  await checkStorage(userId, f.size)
  await checkBeforeUpload(userId, f.durationMs ?? null, f.size)
  const key = `raw/${userId}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}${ext}`
  const made = await r2.send(new CreateMultipartUploadCommand({ Bucket: R2_BUCKET, Key: key, ContentType: f.type || 'video/mp4' }))
  if (!made.UploadId) throw err('Could not start the upload. Try again.', 503, 'unavailable')
  const partSize = partSizeFor(f.size)
  return { key, uploadId: made.UploadId, partSize, partCount: Math.ceil(f.size / partSize) }
}

/** Addresses the phone sends parts to (good for a day), up to 100 at a time */
export async function signParts(userId: string, key: string, uploadId: string, partNumbers: number[]): Promise<Record<string, string>> {
  if (!ownKey(userId, key)) throw err('Not your upload', 403, 'forbidden')
  if (!partNumbers.length || partNumbers.length > 100 || partNumbers.some(n => !Number.isInteger(n) || n < 1 || n > MAX_PARTS)) {
    throw err('Invalid part numbers', 400, 'bad_request')
  }
  const urls: Record<string, string> = {}
  await Promise.all(partNumbers.map(async PartNumber => {
    urls[PartNumber] = await getSignedUrl(r2, new UploadPartCommand({ Bucket: R2_BUCKET, Key: key, UploadId: uploadId, PartNumber }), { expiresIn: URL_TTL_S })
  }))
  return urls
}

/** Joins the parts into the file, then makes the video exactly as the website does (completeUpload) */
export async function finishUpload(userId: string, b: {
  key: string; uploadId: string; parts: { partNumber: number; etag: string }[]; title?: string | null; durationMs?: number | null
}): Promise<string> {
  if (!ownKey(userId, b.key)) throw err('Not your upload', 403, 'forbidden')
  const parts = [...b.parts].sort((a, c) => a.partNumber - c.partNumber)
  if (!parts.length || parts.some((p, i) => p.partNumber !== i + 1)) throw err('Some parts of the upload are missing.', 400, 'parts_missing')
  try {
    await r2.send(new CompleteMultipartUploadCommand({
      Bucket: R2_BUCKET, Key: b.key, UploadId: b.uploadId,
      MultipartUpload: { Parts: parts.map(p => ({ PartNumber: p.partNumber, ETag: p.etag })) },
    }))
  } catch (e) {
    // (joined before, and the answer got lost: the file is there. completeUpload then gives the video it became)
    const there = await r2.send(new HeadObjectCommand({ Bucket: R2_BUCKET, Key: b.key })).then(() => true, () => false)
    if (!there) console.warn('[app-api] completing an upload failed:', (e as Error).message)
    if (!there) throw err('The upload didn’t finish. Try again.', 409, 'upload_incomplete')
  }
  const done = await completeUpload(userId, b.key, b.durationMs ?? undefined, b.title ?? undefined, false)
  return done.video_id as string
}

/** Stops an upload and frees what was sent so far */
export async function abortUpload(userId: string, key: string, uploadId: string): Promise<void> {
  if (!ownKey(userId, key)) throw err('Not your upload', 403, 'forbidden')
  await r2.send(new AbortMultipartUploadCommand({ Bucket: R2_BUCKET, Key: key, UploadId: uploadId })).catch(() => {})
}
