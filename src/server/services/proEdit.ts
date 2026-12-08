/**
 * Pro edit: one raw video → a finished, premium edit made end to end by our own models (the worker's
 * jobs/pro_edit.ts: Gemma decides, our models make the visuals, B-roll and music, the export renders). The page
 * (/videos/<id>/pro-edit) starts it with an optional prompt and shows its progress and the finished video.
 *
 * Only where PRO_EDIT=on (QA while it is being built): everywhere else it does not exist.
 */
import sql from '@/lib/db'
import { r2, R2_BUCKET } from '@/lib/r2'
import { GetObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'

export const proEditOn = () => (process.env.PRO_EDIT ?? '').trim().toLowerCase() === 'on'

const LANGUAGES: Record<string, string> = {
  te: 'Telugu', hi: 'Hindi', ta: 'Tamil', kn: 'Kannada', ml: 'Malayalam', bn: 'Bengali', mr: 'Marathi',
  gu: 'Gujarati', pa: 'Punjabi', or: 'Odia', ur: 'Urdu', en: 'English',
}

/** A prompt is the style asked for: kept short, plain text */
const PROMPT_MAX = 800

export interface ProEditState {
  id: string | null
  status: 'none' | 'queued' | 'running' | 'done' | 'failed'
  progress: number
  stage: string | null
  error: string | null
  prompt: string | null
  created_at: string | null
  /** When done: the finished video and its frame sheet (signed links), and what was made */
  video_url?: string | null
  frames_url?: string | null
  result?: Record<string, unknown> | null
}

function notFound(): never {
  throw Object.assign(new Error('Not found'), { status: 404 })
}

async function ownedVideo(userId: string, videoId: string) {
  const [v] = await sql`SELECT id, user_id, title, status FROM videos WHERE id = ${videoId}`
  if (!v || v.user_id !== userId) notFound()
  return v as { id: string; user_id: string; title: string | null; status: string }
}

/** Starts a Pro edit of the video. Needs its whole transcript (the page reads it first). */
export async function startProEdit(userId: string, videoId: string, prompt?: string): Promise<ProEditState> {
  if (!proEditOn()) notFound()
  const video = await ownedVideo(userId, videoId)
  if (video.status !== 'ready') throw Object.assign(new Error('The video is still being prepared. Try again in a moment.'), { status: 409 })
  const [words] = await sql`
    SELECT count(*)::int AS n FROM transcript_words tw JOIN transcripts t ON t.id = tw.transcript_id WHERE t.video_id = ${videoId}`
  if (!words || words.n < 5) throw Object.assign(new Error("The video's words aren't read yet. Wait for them, then start."), { status: 409 })
  const [running] = await sql`SELECT id FROM pro_edit_jobs WHERE video_id = ${videoId} AND status IN ('queued', 'running') LIMIT 1`
  if (running) throw Object.assign(new Error('A Pro edit of this video is already being made.'), { status: 409 })

  const [t] = await sql`SELECT language FROM transcripts WHERE video_id = ${videoId} ORDER BY created_at DESC LIMIT 1`
  const code = String(t?.language ?? 'en').toLowerCase().split(/[-_]/)[0]
  const language = LANGUAGES[code] ?? 'English'
  const style = (prompt ?? '').replace(/\s+/g, ' ').trim().slice(0, PROMPT_MAX)
  const about = `${language}, one speaker talking to camera${video.title ? `: ${video.title}` : ''}`

  const [job] = await sql`INSERT INTO pro_edit_jobs (video_id, user_id) VALUES (${videoId}, ${userId}) RETURNING id`
  const payload: Record<string, string> = { pro_edit_job_id: job.id, video_id: videoId, user_id: userId, language, about }
  if (style) payload.style = style
  await sql`INSERT INTO jobs (type, payload, status) VALUES ('pro_edit', ${sql.json(payload)}, 'queued')`
  return getProEdit(userId, videoId)
}

/** The video's latest Pro edit: how far it is, and when done the finished video */
export async function getProEdit(userId: string, videoId: string): Promise<ProEditState> {
  if (!proEditOn()) notFound()
  await ownedVideo(userId, videoId)
  const [j] = await sql`
    SELECT p.id, p.status, p.progress, p.stage->>'text' AS stage, p.error, p.result, p.created_at,
      (SELECT payload->>'style' FROM jobs WHERE type = 'pro_edit' AND payload->>'pro_edit_job_id' = p.id::text ORDER BY created_at DESC LIMIT 1) AS prompt
    FROM pro_edit_jobs p WHERE p.video_id = ${videoId} ORDER BY p.created_at DESC LIMIT 1`
  if (!j) return { id: null, status: 'none', progress: 0, stage: null, error: null, prompt: null, created_at: null }
  const state: ProEditState = {
    id: j.id, status: j.status, progress: Number(j.progress ?? 0), stage: j.stage ?? null,
    error: j.status === 'failed' ? friendlyError(j.error) : null, prompt: j.prompt ?? null, created_at: j.created_at,
  }
  if (j.status === 'done' && j.result) {
    const r = j.result as { final_key?: string; frames_key?: string }
    const sign = (key?: string) => key
      ? getSignedUrl(r2, new GetObjectCommand({ Bucket: R2_BUCKET, Key: key }), { expiresIn: 43200 }).catch(() => null)
      : Promise.resolve(null)
    state.video_url = await sign(r.final_key)
    state.frames_url = await sign(r.frames_key)
    state.result = j.result
  }
  return state
}

/** The worker's error, said for a person (the details stay in the logs) */
function friendlyError(error: string | null): string {
  const e = String(error ?? '')
  if (/No words in this video/i.test(e)) return "The video's words weren't ready. Start again once they are."
  if (/not set up/i.test(e)) return 'Pro edit is switched off on this server right now.'
  return 'The edit could not be finished. Try again; if it fails again, tell us.'
}
