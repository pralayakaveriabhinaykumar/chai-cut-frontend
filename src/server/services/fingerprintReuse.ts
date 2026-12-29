/**
 * Spec 015 stage 4 (T065, plan D5): the same file uploaded again by the same account reuses what was
 * read for it. When a video's fingerprint arrives (POST device-results, task 'fingerprint', only with
 * DEVICE_TASKS fingerprint on for the video), the account's own earlier video with the same fingerprint
 * (hash, size, length) that was read in full lends its reading: its latest whole-video transcript and
 * words are copied to the new video, which then opens with captions ready, and "Captions on" for its
 * clips reads nothing again (the worker skips a video already read in full).
 *
 * Never across accounts (the lookup is by the owner's user id). Never for billing: the reading of the
 * new upload is counted and paid at upload as today (readingUsage.ts), this changes nothing there.
 * A video that already has a transcript keeps it.
 */
import sql from '@/lib/db'
import type { FingerprintData } from '@/modules/device/types'
import { FINGERPRINT_DURATION_SLACK_MS } from '@/modules/device/validate'

/** Copies the reading of the account's earlier upload of the same file to `videoId`; returns that video's id, or null */
export async function reuseTranscriptByFingerprint(userId: string, videoId: string, fp: FingerprintData): Promise<string | null> {
  const [match] = await sql<{ video_id: string; transcript_id: string; language: string | null }[]>`
    SELECT v.id AS video_id, t.id AS transcript_id, t.language
    FROM device_results d
    JOIN videos v ON v.id = d.video_id
    JOIN LATERAL (
      SELECT id, language FROM transcripts WHERE video_id = v.id AND whole_video ORDER BY created_at DESC LIMIT 1
    ) t ON true
    WHERE d.task = 'fingerprint' AND d.data->>'hash' = ${fp.hash} AND (d.data->>'size')::bigint = ${fp.size}
      AND abs((d.data->>'duration_ms')::bigint - ${fp.duration_ms}) <= ${FINGERPRINT_DURATION_SLACK_MS}
      AND v.user_id = ${userId} AND v.id <> ${videoId}
      AND EXISTS (SELECT 1 FROM transcript_words w WHERE w.transcript_id = t.id)
    ORDER BY v.created_at DESC
    LIMIT 1`
  if (!match) return null
  const copied = await sql.begin(async tx => {
    // (the new video's own row locked: two fingerprints at once copy once; and it must be this user's)
    const [own] = await tx`SELECT id FROM videos WHERE id = ${videoId} AND user_id = ${userId} FOR UPDATE`
    if (!own) return false
    const [has] = await tx`SELECT 1 FROM transcripts WHERE video_id = ${videoId} LIMIT 1`
    if (has) return false
    const [t] = await tx<{ id: string }[]>`
      INSERT INTO transcripts (video_id, language, whole_video) VALUES (${videoId}, ${match.language}, true) RETURNING id`
    await tx`
      INSERT INTO transcript_words (transcript_id, word, word_roman, start_ms, end_ms, speaker_id, confidence)
      SELECT ${t.id}, word, word_roman, start_ms, end_ms, speaker_id, confidence FROM transcript_words WHERE transcript_id = ${match.transcript_id}`
    return true
  })
  if (copied) console.log(`[fingerprint] video ${videoId}: the same file as ${match.video_id} (same account), its reading reused`)
  return copied ? match.video_id : null
}
