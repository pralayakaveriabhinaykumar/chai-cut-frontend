/**
 * Pro edit: one raw video → a finished, premium edit made end to end by our own models (the worker's
 * jobs/pro_edit.ts: Gemma decides, our models make the visuals, B-roll and music, the export renders). The page
 * (/videos/<id>/pro-edit) starts it with an optional prompt and shows its progress and the finished video.
 *
 * Only where PRO_EDIT=on, for the accounts in PRO_EDIT_USERS (proEditAccess.ts): for everyone else it does not exist.
 */
import { mayProEdit } from './proEditAccess'
import { switches } from '@/server/switches'
import sql from '@/lib/db'
import { r2, R2_BUCKET } from '@/lib/r2'
import { GetObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { isSound, maxMinutes, tooMuchFootage } from '@/lib/footageLimit'

export const proEditOn = () => (process.env.PRO_EDIT ?? '').trim().toLowerCase() === 'on'
/** The chat says what it saw and asks first (proEditChat.ts). The worker's own PRO_BRIEF goes on before this one */
export const proBriefOn = () => proEditOn() && (process.env.PRO_BRIEF ?? '').trim().toLowerCase() === 'on'
/** Voiceover edits: tens of clips and a sound file (the worker's jobs/voiceover_edit.ts). The worker's own VOICEOVER goes on before this
 *  one. Only with the brief on: "Is this your voiceover?" is one of its questions, and a creator's face is not taken away on a guess */
export const proVoiceoverOn = () => proBriefOn() && (process.env.VOICEOVER ?? '').trim().toLowerCase() === 'on'
/** READ_AHEAD=on (here and on the worker): the clips of a chat being written are read as they come in, before it is sent */
export const readAheadOn = () => proBriefOn() && (process.env.READ_AHEAD ?? '').trim().toLowerCase() === 'on'
/** TALK_SONG=on: "Add your song" in the chat, for an edit of someone talking to the camera (talkSong.ts). The worker's own switch
 *  (TALK_FEATURES has song) goes on before this one */
export const talkSongOn = () => proEditOn() && (process.env.TALK_SONG ?? '').trim().toLowerCase() === 'on'
/** REEL_SONG=on, with TALK_SONG: a reel takes their own song too, new or finished. The worker's own REEL_SONG goes on before this one.
 *  (Under a vlog it plays low, under what is said.) */
export const songFor = (kind: string | undefined): boolean => talkSongOn() && (!kind || (process.env.REEL_SONG ?? '').trim().toLowerCase() === 'on')
/** PRO_WIDE=on: a new edit may be asked for in wide, 16:9 (upright unless they choose it). The worker's own switch goes on before
 *  this one: without it the edit would come out upright */
export const proWideOn = () => proEditOn() && (process.env.PRO_WIDE ?? '').trim().toLowerCase() === 'on'
/** REF_FOLLOW=on: a new edit with a reference reel is asked whether the reel's song is used. The worker's own REF_FOLLOW (with its REF_CLOSE and
 *  REEL_SONG) goes on before this one: without it the answer is not read */
export const refFollowOn = () => proEditOn() && (process.env.REF_FOLLOW ?? '').trim().toLowerCase() === 'on'
/** REEL_PANEL=on: “Edit video” opens for a reel cut to music too (services/proEditPanel.ts). The worker's own REEL_PANEL goes on before this one */
export const reelPanelOn = () => proEditOn() && (process.env.REEL_PANEL ?? '').trim().toLowerCase() === 'on'
/** PRO_EDIT_MAX_MINUTES: how much footage one new edit takes, in minutes. Not set or 0: no limit. The worker has the same setting, as the last guard */
export const proMaxMinutes = () => maxMinutes(process.env.PRO_EDIT_MAX_MINUTES)
/** Null: these clips fit in one edit. A length not known yet adds nothing: the worker measures it before anything is paid */
export async function overFootage(ids: string[]): Promise<string | null> {
  const most = proMaxMinutes()
  if (!most) return null
  const rows = await sql`SELECT duration_ms, storage_path FROM videos WHERE id = ANY(${[...new Set(ids)]})`
  return tooMuchFootage(rows.map(r => ({ ms: r.duration_ms as number | null, sound: isSound(r.storage_path as string | null) })), most)
}
/** A finished upload handed to the worker to read: the creator's own, once. False: not read ahead */
export async function readAhead(userId: string, videoId: string): Promise<boolean> {
  if (!readAheadOn() || !/^[0-9a-f-]{36}$/i.test(videoId)) return false
  if ((await switches()).off.pro_edit) return false
  // (no edit can be made with it: reading it is not paid for)
  if (await overFootage([videoId])) return false
  const made = await sql`
    INSERT INTO jobs (type, payload, status)
    SELECT 'pro_edit', jsonb_build_object('ahead', true, 'video_id', id::text, 'user_id', user_id::text), 'queued' FROM videos
    WHERE id = ${videoId} AND user_id = ${userId} AND NOT EXISTS (SELECT 1 FROM jobs WHERE type = 'pro_edit' AND payload->>'ahead' = 'true' AND payload->>'video_id' = ${videoId})
    RETURNING 1`
  return made.length > 0
}
/** CLIPS_60=on: every kind of edit takes up to 60 clips. The worker's own CLIPS_60 goes on before this one; should it not, the chat says how many were looked at */
export const clips60On = () => proEditOn() && (process.env.CLIPS_60 ?? '').trim().toLowerCase() === 'on'
/** Clips one edit takes (the worker's OTHER_CLIPS and VOICEOVER_CLIPS: keep them in step) */
export const mostTakes = () => proVoiceoverOn() || clips60On() ? 60 : 12
/** Null: they fit */
export const overTakes = (n: number, most = mostTakes()) => n > most ? `One edit takes up to ${most} clips and you added ${n}. Take ${n - most} out and send again.` : null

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
  /** How many takes this edit is made from */
  takes?: number
  /** The account's other ready videos, to add as more takes (newest first) */
  candidates?: { id: string; title: string | null; duration_ms: number | null; created_at: string; words_ready: boolean }[]
}

const MAX_TAKES = 12

async function wordsReady(videoId: string): Promise<boolean> {
  const [w] = await sql`
    SELECT count(*)::int AS n FROM transcript_words tw JOIN transcripts t ON t.id = tw.transcript_id WHERE t.video_id = ${videoId}`
  return !!w && w.n >= 5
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
export async function startProEdit(userId: string, videoId: string, prompt?: string, moreTakes: string[] = []): Promise<ProEditState> {
  if (!await mayProEdit(userId)) notFound()
  const video = await ownedVideo(userId, videoId)
  if (video.status !== 'ready') throw Object.assign(new Error('The video is still being prepared. Try again in a moment.'), { status: 409 })
  if (!(await wordsReady(videoId))) throw Object.assign(new Error("The video's words aren't read yet. Wait for them, then start."), { status: 409 })
  // more takes, edited into one with this video (in the order given)
  const more = [...new Set(moreTakes.filter(t => typeof t === 'string' && t !== videoId))], over = clips60On() ? overTakes(more.length + 1) : null
  if (over) throw Object.assign(new Error(over), { status: 400 })
  const extra = clips60On() ? more : more.slice(0, MAX_TAKES - 1)
  const long = await overFootage([videoId, ...extra])
  if (long) throw Object.assign(new Error(long), { status: 400 })
  const reading: string[] = []
  for (const t of extra) {
    const v = await ownedVideo(userId, t)
    if (v.status !== 'ready') throw Object.assign(new Error(`"${v.title ?? 'A take'}" is still being prepared. Try again in a moment.`), { status: 409 })
    if (!(await wordsReady(t))) reading.push(t)
  }
  if (reading.length) {
    // (their words are read first: started here, and the page starts the edit once they are ready)
    const { ensureVideoTranscript } = await import('./transcribe')
    for (const t of reading) await ensureVideoTranscript(t).catch(() => null)
    throw Object.assign(new Error(`Reading the words of ${reading.length} take${reading.length > 1 ? 's' : ''} first (about a minute). Press Start again when they are ready.`), { status: 409 })
  }
  const [running] = await sql`SELECT id FROM pro_edit_jobs WHERE video_id = ${videoId} AND status IN ('queued', 'running') AND stage->>'waiting' IS NULL LIMIT 1`
  if (running) throw Object.assign(new Error('A Pro edit of this video is already being made.'), { status: 409 })

  const [t] = await sql`SELECT language FROM transcripts WHERE video_id = ${videoId} ORDER BY created_at DESC LIMIT 1`
  const code = String(t?.language ?? 'en').toLowerCase().split(/[-_]/)[0]
  const language = LANGUAGES[code] ?? 'English'
  const style = (await import('./planMore')).messageOf(prompt, s => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, PROMPT_MAX))
  const about = `${language}, one speaker talking to camera${extra.length ? ` (${extra.length + 1} takes)` : ''}${video.title ? `: ${video.title}` : ''}`

  await (await import('./spendLimits')).checkBeforePaidJob(userId, 'pro_edit')   // (spec 015: SPEND_LIMITS / SPEND_GUARD; off = nothing)
  const [job] = await sql`INSERT INTO pro_edit_jobs (video_id, user_id) VALUES (${videoId}, ${userId}) RETURNING id`
  const payload: Record<string, unknown> = { pro_edit_job_id: job.id, video_id: videoId, user_id: userId, language, about }
  if (style) payload.style = style
  if (extra.length) payload.video_ids = [videoId, ...extra]
  await sql`INSERT INTO jobs (type, payload, status) VALUES ('pro_edit', ${sql.json(payload as never)}, 'queued')`
  return getProEdit(userId, videoId)
}

/** The video's latest Pro edit: how far it is, and when done the finished video */
export async function getProEdit(userId: string, videoId: string): Promise<ProEditState> {
  if (!await mayProEdit(userId)) notFound()
  await ownedVideo(userId, videoId)
  const [j] = await sql`
    SELECT p.id, p.status, p.progress, p.stage->>'text' AS stage, p.error, p.result, p.created_at,
      (SELECT payload->>'style' FROM jobs WHERE type = 'pro_edit' AND payload->>'pro_edit_job_id' = p.id::text ORDER BY created_at DESC LIMIT 1) AS prompt,
      (SELECT jsonb_array_length(coalesce(payload->'video_ids', '[0]'::jsonb)) FROM jobs WHERE type = 'pro_edit' AND payload->>'pro_edit_job_id' = p.id::text ORDER BY created_at DESC LIMIT 1) AS takes
    FROM pro_edit_jobs p WHERE p.video_id = ${videoId} ORDER BY p.created_at DESC LIMIT 1`
  const candidates = (await sql`
    SELECT v.id, v.title, v.duration_ms, v.created_at,
      EXISTS (SELECT 1 FROM transcripts t WHERE t.video_id = v.id AND EXISTS (SELECT 1 FROM transcript_words tw WHERE tw.transcript_id = t.id)) AS words_ready
    FROM videos v WHERE v.user_id = ${userId} AND v.status = 'ready' AND v.id <> ${videoId}
    ORDER BY v.created_at DESC LIMIT 30`) as unknown as ProEditState['candidates']
  if (!j) return { id: null, status: 'none', progress: 0, stage: null, error: null, prompt: null, created_at: null, candidates }
  const state: ProEditState = {
    id: j.id, status: j.status, progress: Number(j.progress ?? 0), stage: j.stage ?? null,
    error: j.status === 'failed' ? friendlyError(j.error) : null, prompt: j.prompt ?? null, created_at: j.created_at,
    takes: Number(j.takes ?? 1), candidates,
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
  // (the worker's own words when they are meant for the person: a video with no one speaking — retrying cannot help)
  if (/anyone speaking in it|no one speaking in it/i.test(e)) return e.replace(/^Error:\s*/, '')
  if (/^(?:Error:\s*)?Your (?:footage|voiceover) is \d/.test(e)) return e.replace(/^Error:\s*/, '')
  if (/No words in this video/i.test(e)) return "The video's words weren't ready. Start again once they are."
  if (/not set up/i.test(e)) return 'Pro edit is switched off on this server right now.'
  return 'The edit could not be finished. Try again; if it fails again, tell us.'
}
