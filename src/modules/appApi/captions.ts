import type { z } from 'zod'
import sql from '@/lib/db'
import { captionCredits, captionSpan, creditsMode } from '@/lib/credits'
import { clipWords } from '@/server/services/clipEdit'
import { READING_STOPPED, placeInLine, queueRetranscribe, readingFailure, stopClipCaptions } from '@/server/services/transcribe'
import type { Captions, CaptionsBody, WordBody } from './contract'
import { ID, mine, notFound } from './edit'

const own = async (userId: string, clipId: string) => { if (!ID.test(clipId)) throw notFound(); return mine(userId, clipId) }

/** What reading the clip would cost, worked out as queueRetranscribe charges it */
async function price(clip: Awaited<ReturnType<typeof own>>) {
  if (creditsMode() === 'off') return null
  const fresh = captionCredits(clip.end_ms - clip.start_ms)
  const [latest] = await sql<{ id: string; whole_video: boolean | null }[]>`SELECT id, whole_video FROM transcripts WHERE video_id = ${clip.video_id} ORDER BY created_at DESC LIMIT 1`
  if (latest?.whole_video) return { missing: 0, fresh }
  const words = latest ? await sql<{ start_ms: number; end_ms: number }[]>`
    SELECT start_ms, end_ms FROM transcript_words WHERE transcript_id = ${latest.id} AND start_ms >= ${clip.start_ms} AND start_ms < ${clip.end_ms}` : []
  const span = (latest && captionSpan(clip.start_ms, clip.end_ms, words)) || { start_ms: clip.start_ms, end_ms: clip.end_ms }
  return { missing: captionCredits(span.end_ms - span.start_ms), fresh }
}

/** How the clip's captions are coming along: `job`, else one on its way (the editor was closed meanwhile; not an export's own reading) */
export async function readCaptions(userId: string, clipId: string, job: string | null): Promise<z.infer<typeof Captions>> {
  const clip = await own(userId, clipId)
  const [j] = await sql<{ id: string; status: string; error: string | null }[]>`
    SELECT id, status, error FROM jobs WHERE type = 'transcribe' AND payload->>'video_id' = ${clip.video_id} AND payload->>'clip_id' = ${clipId}
      AND ${job && ID.test(job) ? sql`id = ${job}` : sql`status IN ('queued', 'processing') AND payload->>'render_after' IS NULL`}
    ORDER BY created_at DESC LIMIT 1`
  const state = !j || (j.status === 'failed' && j.error === READING_STOPPED) ? 'none' : j.status === 'queued' ? 'waiting' : j.status === 'processing' ? 'reading' : j.status === 'failed' ? 'failed' : 'done'
  const busy = state === 'waiting' || state === 'reading'
  return {
    job: j?.id ?? null, state, place: busy ? await placeInLine(j.id) : null, reason: state === 'failed' ? readingFailure(j.error) : null,
    words: busy ? null : await clipWords(userId, clip) as never, credits: busy ? null : await price(clip),
  }
}

export async function askCaptions(userId: string, clipId: string, b: z.infer<typeof CaptionsBody>) {
  await own(userId, clipId)
  return { job: await queueRetranscribe(userId, clipId, b.language, undefined, { readAll: b.fresh }) ?? null }
}

export async function stopCaptions(userId: string, clipId: string, job: string) {
  await own(userId, clipId)
  // (an export is waiting for this one: stopped with the export, or its clip would stay exporting for ever)
  if (ID.test(job) && (await sql`SELECT 1 FROM jobs WHERE id = ${job} AND payload->>'render_after' IS NOT NULL`).length) return { stopped: false }
  return { stopped: await stopClipCaptions(userId, job) }
}

/** A word put right, in the video's transcript: every clip of it and the export say it so (as api/transcribe/words) */
export async function fixWord(userId: string, clipId: string, b: z.infer<typeof WordBody>) {
  const clip = await own(userId, clipId)
  const [row] = await sql`
    UPDATE transcript_words w SET ${sql({ [b.field]: b.text })} FROM transcripts t
    WHERE w.id = ${b.id} AND t.id = w.transcript_id AND t.video_id = ${clip.video_id} RETURNING w.id`
  if (!row) throw Object.assign(new Error('These captions were made again meanwhile. Open the clip again.'), { status: 404, code: 'not_found' })
}
