/**
 * Pro edit as a chat (/pro-edit): the creator sends videos and a prompt, gets the edit back, and asks for changes in
 * the next message ("make the captions yellow", "make it 30 seconds") — each change is a new pro edit made from the
 * last one (pro_edit_jobs.parent_id; the worker's jobs/pro_edit.ts restores it and changes only what was asked).
 * A chat is its first edit (the root) and the changes after it. Every finished edit is also a clip the editor opens
 * (result.clip_id), to change any bit by hand.
 *
 * Only where PRO_EDIT=on, for the accounts in PRO_EDIT_USERS (proEditAccess.ts).
 */
import { mayProEdit } from './proEditAccess'
import { mustBeOn } from '@/server/switches'
import sql from '@/lib/db'
import { r2, R2_BUCKET } from '@/lib/r2'
import { GetObjectCommand } from '@aws-sdk/client-s3'
import { randomUUID } from 'node:crypto'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { r2UploadStore } from './directUploadsR2'
import { clips60On, mostTakes, overFootage, overTakes, proBriefOn, proEditOn, proMaxMinutes, proVoiceoverOn, proWideOn, readAhead, readAheadOn, reelPanelOn, refFollowOn } from './proEdit'
import { checkedSong, songFor, songShown, talkSongOn, withoutMute, type SongShown } from './talkSong'
import { messageOf, moreAnswers, planMoreOn, shownMore, type SavedMore, type ShownMore } from './planMore'
import { lacksSong, planMusic, songPicksOn, USE, type PlanMusic } from './planMusic'
import { titleOf } from '@/app/pro-edit/message'
import { isSound } from '@/lib/footageLimit'
import { highlightAnswer, highlightSays } from './highlight'
import { REMEMBERED } from './people'
import type { Aside, NextUp } from './proEditMore'
import { chatRootOf } from '@/modules/editor/proSimple'
import { manualFromClip, type ClipState } from '@/modules/editor/proManual'
import { rowOf, same, type Place, type Shot, type ShotRow } from '@/app/pro-edit/shotRow'
import { answeredSays, stillPicked, whoAnswer, type Tapped } from './whoAnswer'

const LANGUAGES: Record<string, string> = {
  te: 'Telugu', hi: 'Hindi', ta: 'Tamil', kn: 'Kannada', ml: 'Malayalam', bn: 'Bengali', mr: 'Marathi',
  gu: 'Gujarati', pa: 'Punjabi', or: 'Odia', ur: 'Urdu', en: 'English',
}
const PROMPT_MAX = 800

export interface ChatSummary { id: string; title: string; created_at: string; status: string; edits: number }
export interface ChatVideo { id: string; title: string | null; duration_ms: number | null; created_at: string; status: string; words_ready: boolean; thumb_url: string | null; /** A sound file (only said where there is a limit on the footage) */ sound?: true }
export interface ChatMessage {
  id: string
  parent_id: string | null
  prompt: string | null
  takes: { id: string; title: string | null }[]
  /** The creator's style reference reel, when one was sent */
  reference_name?: string | null
  /** Their own song (TALK_SONG): sent with this message, playing in its video, or why not */
  song?: SongShown
  /** Every step so far with when it started (the progress card), and the takes' total length (to size the steps) */
  history?: { text: string; at: string }[]
  stage_at?: string | null
  source_s?: number
  /** asking: the brief is on screen, and the edit starts when it is answered */
  status: 'queued' | 'running' | 'done' | 'failed' | 'asking'
  progress: number
  stage: string | null
  error: string | null
  created_at: string
  /** Its clips are being watched for the brief: no edit is being made yet */
  briefing?: boolean
  brief?: ChatBrief | null
  /** CHAT_MORE=on (proEditMore.ts): what they wrote about the plan after this message, and that it is being made again with it */
  plan_said?: string[]
  /** "wait" or "go", with our answer: nothing was made of them */
  asides?: Aside[]
  replanning?: boolean
  /** Which plan it is: goes back with the answer */
  round?: number
  /** What the creator answered, once they have */
  answered?: string[]
  /** When done */
  /** Made in wide, 16:9 (PRO_WIDE). Not there: upright */
  wide?: true
  video_url?: string | null
  reply?: string | null
  /** Why a reel cut to music was made so, line by line (worker: result.montage.says) */
  why?: { label: string; text: string }[]
  /** The shots a name may be for, when we asked which one (worker: result.which) */
  which?: { what: string; url: string | null }[]
  /** The pictures are people: whom the reel is to be about, or nobody (worker: result.which.who) */
  who?: true
  clip_id?: string | null
  changeable?: boolean
  /** The video is there, what a change needs is still being saved (1-2 minutes): the page asks again until it is */
  saving?: boolean
  /** The edit screen can open it (the worker saved what is in it: elements.json) */
  editable?: boolean
  /** REEL_PANEL=on: a reel “Edit video” can open (proEditPanel.ts) */
  panel?: true
  /** Its shots can be shown as a row of cards (the worker saved cards.json); and why the last row sent made no reel */
  cards?: boolean
  cards_refused?: string | null
  /** What kind of reel it is, for changes that suit it. Not there: someone talking to camera */
  kind?: 'music' | 'voice' | 'vlog' | 'dance' | 'tutorial'
  /** That row, to go on from */
  cards_sent?: Place[] | null
  /** Someone talking to camera: its lines and shots can be changed as cards ('soon': they are being saved); and the question that is open, when a part was changed in the chat and by hand (proEditTalkCards.ts) */
  talk_cards?: boolean | 'soon'
  clash?: { part: string; name: string }[] | null
  length_s?: number | null
  seconds?: number | null
  look?: string | null
}

/** What the worker saw and proposes (its lib/brief.ts Brief, the parts shown), with signed links to its pictures and songs */
export interface ChatBrief {
  understood: string
  says: { label: string; text: string }[]
  seen: { shot: string; line: string; url: string | null; doubt?: { field: string; is: string; near: string[]; options: string[] } }[]
  more_shots: number
  notes: string[]
  /** The first time they are asked who someone is: what is remembered, and where to clear it (services/people.ts) */
  remembered?: string
  questions: { id: string; ask: string; why: string; guess: number; /** Tapped on the plan before this one: of `highlight` the shots, of `main` the people (none of them: nobody in particular) */ picked?: string[]; /** Nothing is made before they answer: they asked for one person and did not say whom */ must?: true; /** `guess` is what they typed or tapped before */ said?: true; /** Only while somebody is chosen in that question */ needs?: string; choices: { say: string; does: string; person?: string; /** One of two shots that look alike; its picture is url */ photo?: { shape: number }; /** A moment to highlight */ shot?: string; url: string | null; song_url: string | null }[] }[]
  /** PLAN_MORE=on: what cannot be done, and a talking head part by part (planMore.ts) */
  more?: ShownMore
  /** They sent a reference reel and may have its song (question `ref_song`): what the card says of the music with it, and without it */
  ref_song?: { with: string; without: string }
  /** They speak of a reel to copy that did not come as one: which clip it is is asked (question `ref_which`), or it is not here. It can be added on the card (proEditReel.ts) */
  ref_ask?: 'which' | 'missing'
  /** SONG_PICKS=on: the Music part (planMusic.ts) */
  music?: PlanMusic
}
interface SavedBrief extends Omit<ChatBrief, 'seen' | 'questions' | 'more' | 'music'> {
  more?: SavedMore
  seen: Omit<ChatBrief['seen'][number], 'url'>[]
  questions: (Omit<ChatBrief['questions'][number], 'choices'> & { choices: { say: string; does: string; person?: string; song?: string; photo?: { id: string; shape: number }; shot?: string; pic?: string }[] })[]
}
export interface BriefAnswers { choices: Record<string, Tapped>; fixes: { shot: string; field: string; value: string }[]; names: Record<string, string>; /** Shots to highlight (highlight.ts) */ highlight?: string[]; more?: true; parts?: string[] }

export const fail = (message: string, status: number): never => { throw Object.assign(new Error(message), { status }) }
export const guard = () => { if (!proEditOn()) fail('Not found', 404) }
/** Every call of the chat begins with it: Pro edit is on here, and this account has it (proEditAccess.ts) */
export const guardFor = async (userId: string) => { if (!await mayProEdit(userId)) fail('Not found', 404) }
const clean = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, PROMPT_MAX)

export const sign = (key?: string | null) => key
  ? getSignedUrl(r2, new GetObjectCommand({ Bucket: R2_BUCKET, Key: key }), { expiresIn: 43200 }).catch(() => null)
  : Promise.resolve(null)

/** The chat's page: listChats, for who has Pro edit */
export async function chatsOf(userId: string) { await guardFor(userId); return listChats(userId) }
/** The chats (newest first) and the account's videos to send (its projects, newest first) */
export async function listChats(userId: string): Promise<{ chats: ChatSummary[]; videos: ChatVideo[]; /** VOICEOVER on: a sound file may be sent, and so many clips */ voiceover?: { most: number }; /** CLIPS_60 on: any edit takes so many, with a list and one count for all uploads */ clips?: { most: number }; /** Each upload is handed over as it comes in (api/pro-edit/ahead) */ ahead?: boolean; /** TALK_SONG on: they may add their own song */ song?: boolean; /** …and a reel takes it too, a finished one as well */ reel_song?: boolean; /** PLAN_MORE on: a message may be as long as a script */ long?: boolean; /** REF_FOLLOW on: with a reference reel they are asked about its song */ ref_song?: boolean; /** PRO_EDIT_MAX_MINUTES: how much footage a new edit takes */ max_minutes?: number }> {
  guard()
  // (a folder renamed on the dashboard: its chat has the name too. Loaded here: that file needs this one)
  const named = await import('./proEditFolders').then(async f => { if (!f.proFoldersOn()) return false; await f.ensureFolderSchema(); return true })
  const most = proMaxMinutes()
  const chats = await sql`
    WITH RECURSIVE thread AS (
      SELECT id AS root, id FROM pro_edit_jobs WHERE user_id = ${userId} AND parent_id IS NULL
      UNION ALL SELECT t.root, p.id FROM pro_edit_jobs p JOIN thread t ON p.parent_id = t.id
    )
    SELECT r.id, r.created_at, r.status, coalesce(${named ? sql`r.name` : sql`NULL::text`}, nullif(r.prompt, ''), v.title, 'Pro edit') AS title,
      (SELECT count(*)::int FROM thread t WHERE t.root = r.id) AS edits
    FROM pro_edit_jobs r LEFT JOIN videos v ON v.id = r.video_id
    WHERE r.user_id = ${userId} AND r.parent_id IS NULL ORDER BY r.created_at DESC LIMIT 60`
  const videos = await sql`
    SELECT v.id, v.title, v.duration_ms, v.created_at, v.status, to_jsonb(v)->>'poster_path' AS poster, to_jsonb(v)->>'storage_path' AS file,
      EXISTS (SELECT 1 FROM transcripts t WHERE t.video_id = v.id AND EXISTS (SELECT 1 FROM transcript_words tw WHERE tw.transcript_id = t.id)) AS words_ready
    FROM videos v WHERE v.user_id = ${userId} AND v.role IS DISTINCT FROM 'asset' AND v.status IN ('ready', 'transcribing', 'uploaded')
    ORDER BY v.created_at DESC LIMIT ${proVoiceoverOn() || clips60On() ? 100 : 40}`
  return {
    ...(clips60On() ? { clips: { most: mostTakes() } } : {}), ...(proVoiceoverOn() ? { voiceover: { most: mostTakes() } } : {}), ...(readAheadOn() ? { ahead: true } : {}), ...(talkSongOn() ? { song: true, ...(songFor('music') ? { reel_song: true } : {}) } : {}), ...(planMoreOn() ? { long: true } : {}), ...(proWideOn() ? { wide: true } : {}), ...(refFollowOn() ? { ref_song: true } : {}), ...(most ? { max_minutes: most } : {}),
    chats: chats.map(c => ({ id: c.id, title: planMoreOn() ? titleOf(String(c.title)) : String(c.title).slice(0, 80), created_at: c.created_at, status: c.status, edits: c.edits })),
    videos: await Promise.all(videos.map(async v => ({
      id: v.id, title: v.title, duration_ms: v.duration_ms, created_at: v.created_at, status: v.status, words_ready: v.words_ready,
      thumb_url: await sign(v.poster as string | null), ...(most && isSound(v.file as string | null) ? { sound: true as const } : {}),
    }))),
  }
}

/** A worker without CLIPS_60 looks at the first twelve and says nothing: said here. (One that has it, or a voiceover's, wrote down how many it took) */
export function notTaken(sent: number, result: unknown): string | null {
  const r = (result ?? {}) as { clips_taken?: number; clips_not_taken?: number; montage?: { taken?: number }; voiceover?: { taken?: number } }
  if (!clips60On() || sent <= 12 || r.clips_taken || r.clips_not_taken || (r.montage?.taken ?? r.voiceover?.taken ?? 0) >= sent) return null
  return `You sent ${sent} clips and this edit looked at the first 12: ${sent - 12} ${sent === 13 ? 'was' : 'were'} left out.`
}

async function ownedTakes(userId: string, ids: string[]) {
  const sent = [...new Set(ids.filter(t => typeof t === 'string' && UUID.test(t)))], most = mostTakes()
  // (never dropped without a word. With the switch off, as it was)
  if (sent.length > most && (proVoiceoverOn() || clips60On())) fail(overTakes(sent.length)!, 400)
  const uniq = sent.slice(0, most)
  if (!uniq.length) fail('Add a video first.', 400)
  const rows = await sql`SELECT id, user_id, title, status FROM videos WHERE id = ANY(${uniq})`
  const byId = new Map(rows.map(r => [r.id as string, r]))
  for (const id of uniq) {
    const v = byId.get(id)
    if (!v || v.user_id !== userId) fail('Video not found', 404)
    if (v!.status === 'failed') fail(`"${v!.title ?? 'A video'}" could not be read. Remove it and try again.`, 409)
  }
  const long = await overFootage(uniq)
  if (long) fail(long, 400)
  return uniq.map(id => byId.get(id)!) as { id: string; title: string | null }[]
}

/** The words of each video are read if they aren't yet (the edit waits for them) */
async function readWords(ids: string[]) {
  const { ensureVideoTranscript } = await import('./transcribe')
  for (const id of ids) {
    const [w] = await sql`SELECT EXISTS (SELECT 1 FROM transcripts t WHERE t.video_id = ${id} AND EXISTS (SELECT 1 FROM transcript_words tw WHERE tw.transcript_id = t.id)) AS ok`
    if (w?.ok) continue
    // (just uploaded: the job that makes the file ready is still waiting. By itself it reads no words, so the last file of a set, often
    // the voiceover, was never read: it reads them too)
    const brief = proBriefOn()   // (with the switch off, as it was: whatever is reading it is waited for)
    if (brief) await sql`UPDATE jobs SET payload = payload || '{"transcribe_full": true}'::jsonb WHERE type = 'transcribe' AND payload->>'video_id' = ${id} AND payload->>'clip_id' IS NULL AND status = 'queued'`
    const [busy] = await sql`SELECT 1 FROM jobs WHERE type = 'transcribe' AND payload->>'video_id' = ${id} ${brief ? sql`AND payload->>'transcribe_full' = 'true'` : sql``} AND status IN ('queued', 'processing') LIMIT 1`
    if (!busy) await ensureVideoTranscript(id).catch(() => null)
  }
}

/** An upload of a chat still being written: watched, and what is said in it read, while the others come in (READ_AHEAD=on) */
export async function uploadIn(userId: string, videoId: string): Promise<boolean> {
  if (!await mayProEdit(userId) || !await readAhead(userId, videoId)) return false
  await readWords([videoId])
  return true
}

export async function languageOf(videoId: string) {
  const [t] = await sql`SELECT language FROM transcripts WHERE video_id = ${videoId} ORDER BY created_at DESC LIMIT 1`
  return LANGUAGES[String(t?.language ?? 'en').toLowerCase().split(/[-_]/)[0]] ?? 'English'
}

async function queue(payload: Record<string, unknown>, q = sql) {
  await q`INSERT INTO jobs (type, payload, status) VALUES ('pro_edit', ${sql.json(payload as never)}, 'queued')`
}

export interface Contact { phone?: string; handle?: string; website?: string }
/** The New edit form's contact fields: shown on screen exactly as typed (the worker also finds them in the prompt) */
export function cleanContact(c: unknown): Contact | undefined {
  if (!c || typeof c !== 'object') return undefined
  const o = c as Record<string, unknown>
  const out: Contact = {}
  const phone = String(o.phone ?? '').replace(/[^\d+\s-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 24)
  if (phone.replace(/\D/g, '').length >= 6) out.phone = phone
  const handle = String(o.handle ?? '').trim().replace(/^@*/, '').replace(/[^A-Za-z0-9_.]/g, '').slice(0, 30)
  if (handle.length >= 2) out.handle = `@${handle}`
  const website = String(o.website ?? '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '').replace(/\s/g, '').slice(0, 60)
  if (/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(website)) out.website = website
  return Object.keys(out).length ? out : undefined
}

const REF_MAX_BYTES = 300 * 1024 * 1024
/** It is there in storage, and not over the limit: one that is (a link from before sizes were signed) is thrown away, so the worker never fetches it */
async function uploaded(key: string, missing: string, tooBig: string): Promise<void> {
  const there = await r2UploadStore.head(key)
  if (!there) return fail(missing, 409)
  if (there.size > REF_MAX_BYTES) { await r2UploadStore.remove(key).catch(() => {}); fail(tooBig, 413) }
}
const refPrefix = (userId: string) => `pro_edit_refs/${userId}/`

/** Where the browser puts a style reference reel (a signed upload straight to storage: no reading, no credits) */
export async function referenceUpload(userId: string, name: string, type: string, size: number): Promise<{ key: string; url: string }> {
  await guardFor(userId)
  if (!/^video\//.test(type)) fail('Choose a video for the reference.', 400)
  if (!Number.isSafeInteger(size) || size < 1 || size > REF_MAX_BYTES) fail('The reference video must be under 300 MB.', 400)
  const ext = (String(name).match(/\.(mp4|mov|m4v|webm)$/i)?.[1] ?? 'mp4').toLowerCase()
  const key = `${refPrefix(userId)}${randomUUID()}.${ext}`
  return { key, url: await r2UploadStore.signPut(key, type, size, 3600) }
}

const clipPrefix = (userId: string) => `pro_edit_clips/${userId}/`
/** Where the browser puts the creator's own clip for a B-roll shot (Edit video: "Use my clip"; a signed upload) */
export async function clipUpload(userId: string, name: string, type: string, size: number): Promise<{ key: string; url: string }> {
  await guardFor(userId)
  if (!/^video\//.test(type)) fail('Choose a video clip.', 400)
  if (!Number.isSafeInteger(size) || size < 1 || size > REF_MAX_BYTES) fail('The clip must be under 300 MB.', 400)
  const ext = (String(name).match(/\.(mp4|mov|m4v|webm)$/i)?.[1] ?? 'mp4').toLowerCase()
  const key = `${clipPrefix(userId)}${randomUUID()}.${ext}`
  return { key, url: await r2UploadStore.signPut(key, type, size, 3600) }
}

/** A reference sent with a new edit: this account's own upload, there in storage */
export async function checkedReference(userId: string, ref: unknown): Promise<{ key: string; name: string; song?: boolean } | null> {
  const r = (ref && typeof ref === 'object' ? ref : null) as { key?: unknown; name?: unknown; song?: unknown } | null
  if (!r || typeof r.key !== 'string') return null
  if (!r.key.startsWith(refPrefix(userId)) || r.key.includes('..')) fail('Reference not found.', 404)
  await uploaded(r.key, 'The reference video did not finish uploading. Add it again.', 'The reference video must be under 300 MB.')
  return { key: r.key, name: clean(r.name).slice(0, 80) || 'Reference reel', ...(typeof r.song === 'boolean' && refFollowOn() ? { song: r.song } : {}) }
}

/** A new chat: these videos (in order: several are edited into one) and what to make of them */
export async function startChat(userId: string, takeIds: string[], prompt: string, contactIn?: unknown, referenceIn?: unknown, songIn?: unknown, shapeIn?: unknown): Promise<{ id: string }> {
  await guardFor(userId)
  const style = messageOf(prompt, clean), takes = await ownedTakes(userId, takeIds)
  await readWords(takes.map(t => t.id))
  const language = await languageOf(takes[0].id)
  const about = `${language}, one speaker talking to camera${takes.length > 1 ? ` (${takes.length} takes)` : ''}${takes[0].title ? `: ${takes[0].title}` : ''}`
  const ids = takes.map(t => t.id)
  const reference = await checkedReference(userId, referenceIn), song = await checkedSong(userId, songIn)
  await (await import('./spendLimits')).checkBeforePaidJob(userId, 'pro_edit')   // (spec 015: SPEND_LIMITS / SPEND_GUARD; off = nothing)
  const [job] = await sql`INSERT INTO pro_edit_jobs (video_id, user_id, prompt, video_ids)
    VALUES (${ids[0]}, ${userId}, ${style || null}, ${sql.json(ids as never)}) RETURNING id`
  const contact = cleanContact(contactIn)
  const start = { pro_edit_job_id: job.id, video_id: ids[0], user_id: userId, language, about, ...(style ? { style } : {}), ...(ids.length > 1 ? { video_ids: ids } : {}), ...(contact ? { contact } : {}),
    ...(reference ? { reference_key: reference.key, reference_name: reference.name, ...(reference.song !== undefined ? { reference_song: reference.song } : {}) } : {}), ...(song ? { song_key: song.key, song_name: song.name } : {}), ...(shapeIn === 'wide' && proWideOn() ? { shape: 'wide' } : {}) }
  // (first only watched: the edit's own job is kept beside the brief until it is answered. No place to keep it, because the
  // worker never had its switch on: the edit starts at once, as without a brief)
  const asks = proBriefOn() && await sql`INSERT INTO pro_edit_briefs (edit_id, user_id, start) VALUES (${job.id}, ${userId}, ${sql.json(start as never)})`
    .then(() => true, e => { if ((e as { code?: string }).code !== '42P01') throw e; return false })
  if (asks) await sql`UPDATE pro_edit_jobs SET stage = ${sql.json({ text: 'Watching your clips', briefing: true })} WHERE id = ${job.id}`
  await queue(asks ? { ...start, ask_first: true } : start)
  return { id: job.id as string }
}

const text = (v: unknown, max: number) => [...String(v ?? '').replace(/[\s\p{Cc}\p{Cs}]+/gu, ' ').trim()].slice(0, max).join('')
/** Only answers to what was asked: a choice there is, a word from the list of a shot in doubt, a name for a face shown */
export function cleanAnswers(b: SavedBrief | null, input: unknown): BriefAnswers {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>, out: BriefAnswers = { choices: {}, fixes: [], names: {} }
  const map = (v: unknown) => (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  for (const q of b?.questions ?? []) {
    const n = whoAnswer(q, map(o.choices)[q.id])
    if (n !== undefined) out.choices[q.id] = n
    for (const c of q.choices) if (c.person) { const name = text(map(o.names)[c.person], 40); if (name) out.names[c.person] = name }
  }
  for (const s of b?.seen ?? []) {
    const f = (Array.isArray(o.fixes) ? o.fixes : []).find(x => x?.shot === s.shot && x?.field === s.doubt?.field)
    if (s.doubt && s.doubt.options.includes(f?.value)) out.fixes.push({ shot: s.shot, field: s.doubt.field, value: f.value })
  }
  return Object.assign(out, highlightAnswer(b, o), moreAnswers(b?.more, o))
}

/** The brief answered, or "Go with your plan" (nothing in it): now, and only once, the edit starts */
export async function answerBrief(userId: string, chatId: string, input: unknown): Promise<{ id: string }> {
  await guardFor(userId)
  if (!UUID.test(chatId)) fail('Not found', 404)
  // (one that never had a brief at all is not found, whatever else is wrong)
  const [row] = await sql`SELECT status, brief, coalesce((start->>'round')::int, 0) AS round FROM pro_edit_briefs WHERE edit_id = ${chatId} AND user_id = ${userId}`.catch(e => { if (e?.code === '42P01') return []; throw e })
  if (!row) fail('Not found', 404)
  // (CHAT_MORE: a plan can be made again. What was tapped is for the one that was on the screen)
  const round = Number((input as { round?: unknown } | null)?.round ?? 0) || 0, newer = 'The plan has changed. Look at the new one, then press the button.'
  if (row.status === 'reading') fail(row.round ? 'I am making a new plan with what you said.' : 'I am still watching your clips.', 409)
  if (row.status !== 'answered' && row.round !== round) fail(newer, 409)
  const answers = cleanAnswers(row.brief as SavedBrief | null, input), open = row.status === 'answered' ? undefined : (row.brief as SavedBrief | null)?.questions.find(q => q.must && answers.choices[q.id] === undefined && !stillPicked(q))
  if (open) fail(`Tap your answer first: ${open.ask}`, 400)
  await mustBeOn('pro_edit')
  await sql.begin(async tx => {
    const [mine] = await tx`UPDATE pro_edit_briefs SET status = 'answered', answers = ${tx.json(answers as never)}, answered_at = now()
      WHERE edit_id = ${chatId} AND user_id = ${userId} AND status IN ('ready', 'failed') AND coalesce((start->>'round')::int, 0) = ${round} RETURNING start`
    // (tapped twice: the edit is on its way already. Or they wrote something in another tab in this moment)
    if (!mine) { const [now] = await tx`SELECT status FROM pro_edit_briefs WHERE edit_id = ${chatId}`; if (now && now.status !== 'answered') fail(newer, 409); return }
    await tx`UPDATE pro_edit_jobs SET stage = NULL, progress = 0 WHERE id = ${chatId}`
    await tx`INSERT INTO jobs (type, payload, status) VALUES ('pro_edit', ${tx.json(mine.start)}, 'queued')`
  })
  return { id: chatId }
}
/** Nobody is remembered for them, and no other plan ever asked who someone is */
async function firstAsked(userId: string, chatId: string): Promise<boolean> {
  const [other] = await sql`SELECT 1 FROM pro_edit_briefs WHERE user_id = ${userId} AND edit_id <> ${chatId} AND status = 'answered' AND brief @> '{"questions": [{"id": "main"}]}' LIMIT 1`
  return !other && !(await sql`SELECT 1 FROM footage_people WHERE user_id = ${userId} LIMIT 1`.catch(e => { if (e?.code === '42P01') return []; throw e })).length
}
async function shownBrief(b: SavedBrief, media: Record<string, string>, start?: { song_key?: string; song_name?: string }): Promise<ChatBrief> {
  const url = (id?: string) => sign(id ? media[id] : null), more = await shownMore(b.more, url), music = planMusic(b as Parameters<typeof planMusic>[0], start)
  if (more && music?.song) more.cannot = more.cannot.filter(c => !lacksSong(c))
  return {
    understood: b.understood, says: b.says, more_shots: b.more_shots, notes: b.notes,
    seen: await Promise.all(b.seen.map(async ({ shot, line, doubt }) => ({ shot, line, doubt, url: await url(shot) }))),
    questions: await Promise.all(b.questions.map(async q => ({ id: q.id, ask: q.ask, why: q.why, guess: q.guess, ...(q.picked ? { picked: q.picked } : {}), ...(q.must ? { must: true as const } : {}), ...(q.said ? { said: true as const } : {}), ...(q.needs ? { needs: q.needs } : {}),
      choices: await Promise.all(q.choices.map(async c => ({ say: c.say, does: c.does, person: c.person, ...(c.photo ? { photo: { shape: c.photo.shape } } : {}), ...(c.shot ? { shot: c.shot } : {}), url: await url(c.person ?? c.photo?.id ?? c.pic), song_url: await url(c.song) }))) }))),
    ...(more ? { more } : {}), ...(music ? { music } : {}), ...(typeof b.ref_song?.with === 'string' ? { ref_song: { with: b.ref_song.with, without: String(b.ref_song.without ?? '') } } : {}), ...(refFollowOn() && (b.ref_ask === 'which' || b.ref_ask === 'missing') ? { ref_ask: b.ref_ask } : {}),
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function thread(userId: string, chatId: string, q = sql) {
  if (!UUID.test(chatId)) fail('Not found', 404)
  const rows = await q`
    WITH RECURSIVE t AS (
      SELECT p.*, 0 AS depth FROM pro_edit_jobs p WHERE p.id = ${chatId} AND p.user_id = ${userId} AND p.parent_id IS NULL
      UNION ALL SELECT p.*, t.depth + 1 FROM pro_edit_jobs p JOIN t ON p.parent_id = t.id
    )
    SELECT t.id, t.parent_id, t.prompt AS typed, t.video_id, t.status, t.progress, t.stage->>'text' AS stage, t.stage AS stage_json, t.error, t.result, t.created_at,
      (SELECT payload->>'reference_name' FROM jobs WHERE type = 'pro_edit' AND payload->>'pro_edit_job_id' = t.id::text ORDER BY created_at DESC LIMIT 1) AS reference_name,
      (SELECT payload->>'song_name' FROM jobs WHERE type = 'pro_edit' AND payload->>'pro_edit_job_id' = t.id::text ORDER BY created_at DESC LIMIT 1) AS song_name,
      (SELECT payload->'cards' FROM jobs WHERE type = 'pro_edit' AND payload->>'pro_edit_job_id' = t.id::text ORDER BY created_at DESC LIMIT 1) AS cards,
      coalesce(t.prompt, (SELECT payload->>'style' FROM jobs WHERE type = 'pro_edit' AND payload->>'pro_edit_job_id' = t.id::text ORDER BY created_at DESC LIMIT 1)) AS prompt,
      coalesce(t.video_ids, (SELECT payload->'video_ids' FROM jobs WHERE type = 'pro_edit' AND payload->>'pro_edit_job_id' = t.id::text ORDER BY created_at DESC LIMIT 1)) AS video_ids
    FROM t ORDER BY t.created_at`
  if (!rows.length) fail('Not found', 404)
  return rows
}

/** Done with the new version or not at all */
export type Also = (tx: typeof sql, id: string) => Promise<void>
/** A new version of the chat's edit, and its job. One at a time: of two sent at once (two tabs) the second is told to wait, or it
 *  would be made from the version without the first */
export async function addVersion(userId: string, chatId: string, busy: string, v: { ids: string[]; prompt: string; parent: string }, payload: Record<string, unknown>, also?: Also): Promise<string> {
  await (await import('./spendLimits')).checkBeforePaidJob(userId, 'pro_edit')   // (spec 015: SPEND_LIMITS / SPEND_GUARD; off = nothing)
  return sql.begin(async t => {
    const tx = t as unknown as typeof sql
    await tx`SELECT id FROM pro_edit_jobs WHERE id = ${chatId} AND user_id = ${userId} FOR UPDATE`
    if ((await thread(userId, chatId, tx)).some(r => r.status === 'queued' || r.status === 'running')) fail(busy, 409)
    const [job] = await tx`INSERT INTO pro_edit_jobs (video_id, user_id, prompt, video_ids, parent_id)
      VALUES (${v.ids[0]}, ${userId}, ${v.prompt}, ${tx.json(v.ids as never)}, ${v.parent}) RETURNING id`
    await queue({ pro_edit_job_id: job.id, video_id: v.ids[0], user_id: userId, parent_id: v.parent, ...payload, ...(v.ids.length > 1 ? { video_ids: v.ids } : {}) }, tx)
    await also?.(tx, job.id as string)
    return job.id as string
  }) as Promise<string>
}

/** An edit that is made but not saved for changes yet. Not for ever: a server that stopped in the middle never says it is over */
export function stillSaving(result: unknown, createdAt: unknown, now = Date.now()): boolean {
  const r = (result ?? {}) as { saving?: unknown; changeable?: unknown; seconds?: unknown }
  const made = new Date(createdAt as string).getTime() + Number(r.seconds ?? 0) * 1000
  return r.saving === true && r.changeable === false && now - made < 30 * 60_000
}

/** A chat's messages: each edit with what was asked, how far it is, and when done the video and the answer */
export async function getChat(userId: string, chatId: string): Promise<{ id: string; messages: ChatMessage[]; /** CHAT_MORE on: they can write at any time; and what waits for the video being made */ more?: true; next?: NextUp[] }> {
  await guardFor(userId)
  const rows = await thread(userId, chatId)
  const allIds = [...new Set(rows.flatMap(r => (Array.isArray(r.video_ids) && r.video_ids.length ? r.video_ids : [r.video_id]) as string[]))]
  const vids = await sql`SELECT id, title, duration_ms FROM videos WHERE id = ANY(${allIds})`
  const titles = new Map(vids.map(v => [v.id as string, v.title as string | null]))
  const lengthMs = new Map(vids.map(v => [v.id as string, Number(v.duration_ms ?? 0)]))
  // (a chat that was being asked when the switch went off is still answered: the brief's rows say so, not the switch)
  const stage = rows[0].stage_json as { waiting?: boolean; briefing?: boolean } | null
  const [brief] = proBriefOn() || stage?.waiting || stage?.briefing ? await sql`SELECT status, brief, media, answers, answered_at, start FROM pro_edit_briefs WHERE edit_id = ${chatId}`.catch(e => { if (e?.code === '42P01') return []; throw e }) : []
  const messages = await Promise.all(rows.map(async (r): Promise<ChatMessage> => {
    const ids = (Array.isArray(r.video_ids) && r.video_ids.length ? r.video_ids : [r.video_id]) as string[]
    const res = (r.result ?? {}) as { final_key?: string; reply?: string; clip_id?: string; changeable?: boolean; editable?: boolean; length_s?: number; seconds?: number; look?: { name?: string } }
    const m: ChatMessage = {
      id: r.id, parent_id: r.parent_id, prompt: r.prompt ?? null, takes: r.parent_id ? [] : ids.map(id => ({ id, title: titles.get(id) ?? null })),
      status: r.status, progress: Number(r.progress ?? 0), stage: r.stage ?? null, error: r.status === 'failed' ? friendly(r.error) : null, created_at: r.created_at,
      reference_name: r.reference_name ?? null,
      history: Array.isArray((r.stage_json as { history?: unknown } | null)?.history) ? (r.stage_json as { history: { text: string; at: string }[] }).history : [],
      stage_at: (r.stage_json as { at?: string } | null)?.at ?? null,
      source_s: Math.round(ids.reduce((a, id) => a + (lengthMs.get(id) ?? 0), 0) / 1000),
    }
    // (they typed nothing: the words that go with a song put in on the plan card are ours)
    if (songPicksOn() && !r.parent_id && r.typed == null && m.prompt === USE) m.prompt = null
    if (brief && !r.parent_id) {
      // (a worker with its switch off makes the edit at once: its own steps take the place of this one)
      if (brief.status === 'reading') m.briefing = !!stage?.briefing
      else if (brief.status !== 'answered') { m.status = 'asking'; m.brief = brief.brief ? await shownBrief(brief.brief as SavedBrief, (brief.media ?? {}) as Record<string, string>, brief.start) : null; if (m.brief?.questions.some(q => q.id === 'main') && await firstAsked(userId, chatId)) m.brief.remembered = REMEMBERED }
      else {
        // (the clock of the edit starts at the answer, not at the upload)
        m.created_at = brief.answered_at
        const chosen = ((brief.answers as BriefAnswers | null)?.choices ?? {})
        m.answered = ((brief.brief as SavedBrief | null)?.questions ?? []).flatMap(q => q.id === 'highlight' ? highlightSays(brief.brief as SavedBrief, brief.answers as BriefAnswers | null) : answeredSays(q, chosen[q.id]))
      }
    }
    if (r.status === 'done') {
      m.video_url = await sign(res.final_key)
      const why = (r.result as { montage?: { says?: { label: string; text: string }[] } } | null)?.montage?.says
      m.why = Array.isArray(why) ? why.map(w => ({ label: String(w.label), text: String(w.text) })) : undefined
      // (the reasons are shown as a list of their own: the reply keeps what comes before them)
      m.reply = (m.why && !r.parent_id ? res.reply?.split('\n')[0] : res.reply) ?? null
      const unseen = r.parent_id ? null : notTaken(ids.length, r.result)
      if (unseen) m.reply = [m.reply, unseen].filter(Boolean).join(' ')
      const which = (r.result as { which?: { shots?: { what?: string }[]; pictures?: (string | null)[] } | null } | null)?.which
      if (which?.shots) m.which = await Promise.all(which.shots.map(async (s, i) => ({ what: String(s.what ?? ''), url: await sign(which.pictures?.[i]) })))
      if (Array.isArray((which as { who?: unknown } | null | undefined)?.who)) m.who = true
      m.clip_id = res.clip_id ?? null
      m.changeable = res.changeable !== false && !!res.final_key
      m.saving = stillSaving(r.result, r.created_at)
      m.editable = res.editable === true
      if (reelPanelOn() && (res as { panel?: boolean }).panel) m.panel = true
      m.kind = kindOf(r.result)
      m.cards = (res as { cards?: boolean }).cards === true
      m.cards_refused = (res as { cards_refused?: string | null }).cards_refused ?? null
      m.cards_sent = m.cards_refused ? (r.cards as Place[] | null) ?? null : null
      const talk = (res as { talk_cards?: boolean | 'soon' }).talk_cards
      if (talk) { m.talk_cards = talk; m.clash = (await import('./proEditTalkCards')).askedIn(r.result) }
      m.length_s = res.length_s ?? null
      m.seconds = res.seconds ?? null
      m.look = res.look?.name ?? null
      if ((res as { shape?: string }).shape === 'wide') m.wide = true
    }
    // (put in or taken out on the plan card: the edit that waits has it, its first job does not)
    const sent = m.status === 'asking' && songPicksOn() ? brief.start?.song_name : r.song_name
    const song = talkSongOn() ? songShown(sent ?? null, r.result, kindOf(r.result), r.status === 'done') : undefined
    if (song) m.song = song
    return m
  }))
  const { asidesIn, chatMoreOn, saidIn } = await import('./proEditMore')
  if (!chatMoreOn()) return { id: chatId, messages }
  const { first, plan, next, round, replanning } = await saidIn(chatId), m = messages[0]
  m.round = round
  if (plan.length) Object.assign(m, { prompt: first, plan_said: plan, ...(m.briefing && replanning ? { replanning } : {}) })
  for (const a of await asidesIn(chatId, messages.map((x, i) => ({ id: x.id, status: x.status, at: rows[i].created_at })), brief?.status === 'answered' ? brief.answered_at : null)) (messages.find(x => x.id === a.on)!.asides ??= []).push(a)
  return { id: chatId, messages, more: true, next }
}

/** The chat a Pro edit's editor clip came from (spec 008: the editor's "Back to chat"); null when not found */
export async function proEditChatOf(userId: string, clipId: string): Promise<{ chatId: string; editId: string } | null> {
  const [hit] = await sql`SELECT id FROM pro_edit_jobs WHERE user_id = ${userId} AND result->>'clip_id' = ${clipId} LIMIT 1`
  if (!hit) return null
  // (the chain up to the first message: a chat is at most a few dozen versions)
  const rows = await sql<{ id: string; parent_id: string | null }[]>`
    WITH RECURSIVE up AS (
      SELECT id, parent_id, 0 AS depth FROM pro_edit_jobs WHERE id = ${hit.id} AND user_id = ${userId}
      UNION ALL
      SELECT j.id, j.parent_id, up.depth + 1 FROM pro_edit_jobs j JOIN up ON j.id = up.parent_id WHERE j.user_id = ${userId} AND up.depth < 200
    ) SELECT id, parent_id FROM up`
  return { chatId: chatRootOf(rows, hit.id as string), editId: hit.id as string }
}

/**
 * What the creator changed by hand in a finished edit's clip (spec 008 stage 7), as the worker's `manual`: the clip now
 * vs the clip as the worker made it (clip_ai_made), by the edit's elements.json numbers. `notKept`: what a change cannot
 * carry (said to the creator). An edit from before the made copy was kept, with edits by hand: `older` (none carried).
 */
export async function handEditsOf(userId: string, edit: { id: string; result: unknown }): Promise<{ manual: ManualEdits; notKept: string[]; older: boolean }> {
  const none = { manual: {}, notKept: [] as string[], older: false }
  const clipId = (edit.result as { clip_id?: string } | null)?.clip_id
  if (!clipId || !UUID.test(clipId)) return none
  const [clip] = await sql`SELECT c.id, c.video_id FROM clips c JOIN videos v ON v.id = c.video_id WHERE c.id = ${clipId} AND v.user_id = ${userId}`
  if (!clip) return none
  const [overlays, segments, audio, [madeRow]] = await Promise.all([
    sql`SELECT * FROM overlays WHERE clip_id = ${clipId} ORDER BY z_index`,
    sql`SELECT s.id, s.start_ms, s.end_ms, s.video_offset_ms, COALESCE(json_agg(jsonb_build_object('source_video_id', b.source_video_id,
          'source_offset_ms', b.source_offset_ms, 'graphic', to_jsonb(b)->'graphic') ORDER BY b.slot_index) FILTER (WHERE b.id IS NOT NULL), '[]') AS crop_boxes
        FROM segments s LEFT JOIN crop_boxes b ON b.segment_id = s.id WHERE s.clip_id = ${clipId} GROUP BY s.id ORDER BY s.start_ms`,
    sql`SELECT storage_path, start_ms, end_ms, volume, muted FROM audio_tracks WHERE clip_id = ${clipId} ORDER BY start_ms`,
    sql`SELECT made FROM clip_ai_made WHERE clip_id = ${clipId}`,
  ])
  const now = { overlays, segments, audio } as unknown as ClipState
  const made = madeRow?.made as { overlays?: unknown[]; segments?: unknown[]; audio_tracks?: unknown[] } | undefined
  if (!made?.audio_tracks) {
    // (made before the copy was kept: hand edits can't be told apart from what the edit made — said when there are any)
    const touched = (overlays as unknown as { graphic?: { edited?: boolean } | null }[]).some(o => o.graphic?.edited)
    return { ...none, older: touched }
  }
  const obj = await r2.send(new GetObjectCommand({ Bucket: R2_BUCKET, Key: `pro_edits/${edit.id}/elements.json` })).catch(() => null)
  const text = await obj?.Body?.transformToString().catch(() => null)
  if (!text) return none
  // (B-roll swapped in the editor: a stock clip or an upload in this account's videos)
  const ids = [...new Set((segments as unknown as { crop_boxes: { source_video_id: string | null }[] }[]).flatMap(s => s.crop_boxes.map(b => b.source_video_id)).filter((x): x is string => !!x))]
  const keys = new Map<string, string>()
  if (ids.length) for (const v of await sql`SELECT id, storage_path FROM videos WHERE user_id = ${userId} AND id = ANY(${ids}) AND storage_path IS NOT NULL`) keys.set(v.id as string, v.storage_path as string)
  const r = manualFromClip(JSON.parse(text), { overlays: made.overlays ?? [], segments: made.segments ?? [], audio: made.audio_tracks ?? [] } as unknown as ClipState, now,
    { mainVideoId: clip.video_id as string, userId, keyOf: id => keys.get(id) ?? null })
  return { manual: cleanManual(r.manual), notKept: r.notKept, older: false }
}

/** The next message: a change to the chat's latest finished edit */
export async function sendChange(userId: string, chatId: string, prompt: string, songIn?: unknown, also?: Also): Promise<{ id: string; kept: boolean; notKept: string[]; older: boolean }> {
  await guardFor(userId)
  const song = await checkedSong(userId, songIn)
  // (a song may be the whole message)
  const change = messageOf(prompt, clean) || (song ? 'Use my song.' : '')
  if (!change) fail('Say what to change.', 400)
  const rows = await thread(userId, chatId)
  const busy = 'Wait for this edit to finish, then ask for the change.'
  if (rows.some(r => r.status === 'queued' || r.status === 'running')) fail(busy, 409)
  const last = [...rows].reverse().find(r => r.status === 'done')
  if (!last) fail('There is no finished edit to change yet. Start a new one.', 409)
  if (stillSaving(last!.result, last!.created_at)) fail('Your video is ready, and I am still saving it so that it can be changed. Send this again in a minute.', 409)
  if ((last!.result as { changeable?: boolean } | null)?.changeable === false) fail('This edit was made before changes were possible: start a new chat with the same videos.', 409)
  // (a vlog is changed as a voiceover is, from what was saved of it: one without that has nowhere for a song)
  if (song && kindOf(last!.result) === 'vlog' && !(last!.result as { voiceover?: unknown }).voiceover) fail('Your song cannot be put in this video any more. Start a new edit with the same clips and add your song there.', 409)
  if (song && !songFor(kindOf(last!.result))) fail('Your own song works only in an edit where someone talks to the camera. Remove it and send again.', 409)
  const ids = (Array.isArray(last!.video_ids) && last!.video_ids.length ? last!.video_ids : [last!.video_id]) as string[]
  const language = await languageOf(ids[0])
  const [v] = await sql`SELECT title FROM videos WHERE id = ${ids[0]}`
  const about = `${language}, one speaker talking to camera${ids.length > 1 ? ` (${ids.length} takes)` : ''}${v?.title ? `: ${v.title}` : ''}`
  // (what the creator changed by hand in this version's clip goes with the change: kept, not lost — spec 008 stage 7)
  const hand = await handEditsOf(userId, last! as unknown as { id: string; result: unknown })
    .catch(e => { console.warn('[pro-edit] hand edits not read:', e instanceof Error ? e.message : e); return { manual: {} as ManualEdits, notKept: [] as string[], older: false } })
  if (song) hand.manual = withoutMute(hand.manual)
  const kept = Object.keys(hand.manual).length > 0
  const id = await addVersion(userId, chatId, busy, { ids, prompt: change, parent: last!.id }, { language, about, style: change, ...(kept ? { manual: hand.manual } : {}), ...(song ? { song_key: song.key, song_name: song.name } : {}) }, also)
  return { id, kept, notKept: hand.notKept, older: hand.older }
}

// ── The edit screen: a finished edit changed by hand (captions, graphics' words, B-roll, music, end card) ──────────

export interface Elements {
  caption_language: 'roman' | 'native'
  captions: { from: number; to: number; start_ms: number; end_ms: number; text: string }[]
  graphics: { n: number; template: string; start_ms: number; end_ms: number; placed: boolean; off: boolean; fields: { path: string; label: string; value: string }[] }[]
  broll: { n: number; start_ms: number; end_ms: number; idea: string; kind: string; off: boolean }[]
  music: { on: boolean; mood: string | null; volume_db: number | null }
  end_card: { text: string; subtitle: string; cta: string } | null
}
export interface ManualEdits {
  captions?: { from: number; to: number; text: string }[]
  graphics?: { n: number; off?: boolean; fields?: Record<string, string> }[]
  /** own_key: the creator's own clip in that shot's place (an upload under pro_edit_clips/<user>/, or from the editor a
   *  stock clip / upload in their videos, raw/<user>/) */
  broll?: { n: number; off: boolean; own_key?: string }[]
  /** adjust_db / file_key / sounds: from the editor, carried through a chat change (spec 008 stage 7) */
  music?: { on?: boolean; volume_db?: number; adjust_db?: number; file_key?: string }
  sounds?: { on?: boolean; adjust_db?: number }
  end_card?: { off?: boolean; text?: string; subtitle?: string; cta?: string }
}

/** What is in one finished edit of this chat, for the edit screen, with its video */
export async function getElements(userId: string, chatId: string, editId: string): Promise<{ edit_id: string; video_url: string | null; wide?: true; elements: Elements }> {
  await guardFor(userId)
  const rows = await thread(userId, chatId)
  const edit = rows.find(r => r.id === editId)
  if (!edit || edit.status !== 'done') fail('Not found', 404)
  const res = (edit!.result ?? {}) as { final_key?: string; editable?: boolean; shape?: string }
  if (!res.editable) fail('This edit was made before the edit screen existed: ask for the change in the chat instead.', 409)
  const obj = await r2.send(new GetObjectCommand({ Bucket: R2_BUCKET, Key: `pro_edits/${editId}/elements.json` })).catch(() => null)
  const text = await obj?.Body?.transformToString().catch(() => null)
  if (!text) fail('This edit cannot be opened in the edit screen.', 409)
  return { edit_id: editId, video_url: await sign(res.final_key), ...(res.shape === 'wide' ? { wide: true as const } : {}), elements: JSON.parse(text!) as Elements }
}

const str = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const idx = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) < 100000 ? (v as number) : null

/** Only what the edit screen can change, in size */
function cleanManual(m: unknown): ManualEdits {
  const o = (m && typeof m === 'object' ? m : {}) as Record<string, unknown>
  const out: ManualEdits = {}
  if (Array.isArray(o.captions)) out.captions = o.captions.slice(0, 400).flatMap(c => {
    const from = idx(c?.from), to = idx(c?.to)
    return from !== null && to !== null && to >= from ? [{ from, to, text: str(c?.text, 200) }] : []
  })
  if (Array.isArray(o.graphics)) out.graphics = o.graphics.slice(0, 80).flatMap(g => {
    const n = idx(g?.n)
    if (n === null) return []
    const fields: Record<string, string> = {}
    for (const [k, v] of Object.entries((g?.fields && typeof g.fields === 'object' ? g.fields : {}) as Record<string, unknown>).slice(0, 40)) {
      if (/^[\w.]{1,60}$/.test(k) && !k.split('.').some(p => ['__proto__', 'prototype', 'constructor'].includes(p))) fields[k] = str(v, 160)
    }
    return [{ n, ...(typeof g?.off === 'boolean' ? { off: g.off } : {}), ...(Object.keys(fields).length ? { fields } : {}) }]
  })
  if (Array.isArray(o.broll)) out.broll = o.broll.slice(0, 80).flatMap(b => idx(b?.n) !== null && typeof b?.off === 'boolean'
    ? [{ n: b.n as number, off: b.off as boolean, ...(typeof b?.own_key === 'string' && b.own_key.length < 300 ? { own_key: b.own_key } : {}) }] : [])
  if (o.music && typeof o.music === 'object') {
    const mu = o.music as Record<string, unknown>
    out.music = { ...(typeof mu.on === 'boolean' ? { on: mu.on } : {}), ...(typeof mu.volume_db === 'number' && Number.isFinite(mu.volume_db) ? { volume_db: Math.max(-36, Math.min(-12, mu.volume_db)) } : {}),
      ...(typeof mu.adjust_db === 'number' && Number.isFinite(mu.adjust_db) ? { adjust_db: Math.max(-20, Math.min(20, Math.round(mu.adjust_db))) } : {}),
      ...(typeof mu.file_key === 'string' && mu.file_key.length < 300 ? { file_key: mu.file_key } : {}) }
  }
  if (o.sounds && typeof o.sounds === 'object') {
    const so = o.sounds as Record<string, unknown>
    out.sounds = { ...(typeof so.on === 'boolean' ? { on: so.on } : {}),
      ...(typeof so.adjust_db === 'number' && Number.isFinite(so.adjust_db) ? { adjust_db: Math.max(-20, Math.min(20, Math.round(so.adjust_db))) } : {}) }
  }
  if (o.end_card && typeof o.end_card === 'object') {
    const e = o.end_card as Record<string, unknown>
    out.end_card = { ...(e.off === true ? { off: true } : {}) }
    for (const k of ['text', 'subtitle', 'cta'] as const) if (typeof e[k] === 'string') out.end_card[k] = str(e[k], 120)
  }
  for (const k of Object.keys(out) as (keyof ManualEdits)[]) {
    const v = out[k]
    if (Array.isArray(v) ? !v.length : !Object.keys(v ?? {}).length) delete out[k]
  }
  return out
}

/** The creator's edits from the edit screen: a new edit made from that one, exactly as typed (no AI in between) */
export async function sendManual(userId: string, chatId: string, editId: string, manualIn: unknown): Promise<{ id: string }> {
  await guardFor(userId)
  const manual = cleanManual(manualIn)
  if (!Object.keys(manual).length) fail('Nothing was changed.', 400)
  // the creator's own clips: this account's uploads, finished
  for (const b of manual.broll ?? []) {
    if (!b.own_key) continue
    if (!b.own_key.startsWith(clipPrefix(userId)) || b.own_key.includes('..')) fail('Clip not found.', 404)
    await uploaded(b.own_key, 'A clip did not finish uploading. Add it again.', 'The clip must be under 300 MB.')
  }
  const rows = await thread(userId, chatId)
  const busy = 'Wait for this edit to finish, then make your changes.'
  if (rows.some(r => r.status === 'queued' || r.status === 'running')) fail(busy, 409)
  const base = rows.find(r => r.id === editId)
  if (!base || base.status !== 'done') fail('Not found', 404)
  if (!(base!.result as { editable?: boolean } | null)?.editable) fail('This edit cannot be opened in the edit screen.', 409)
  const ids = (Array.isArray(base!.video_ids) && base!.video_ids.length ? base!.video_ids : [base!.video_id]) as string[]
  const language = await languageOf(ids[0])
  const parts = [manual.captions?.length && `${manual.captions.length} caption${manual.captions.length === 1 ? '' : 's'}`,
    manual.graphics?.length && `${manual.graphics.length} graphic${manual.graphics.length === 1 ? '' : 's'}`,
    manual.broll?.length && 'B-roll', manual.music && 'music', manual.end_card && 'end card'].filter(Boolean)
  const label = `Edited by hand: ${parts.join(', ')}`
  return { id: await addVersion(userId, chatId, busy, { ids, prompt: label, parent: base!.id }, { language, manual }) }
}

/** By what the worker wrote on its row */
export function kindOf(result: unknown): ChatMessage['kind'] {
  const r = (result ?? {}) as { montage?: unknown; voiceover?: unknown; tutorial?: unknown; own_sound?: { kind?: string } }
  return r.tutorial ? 'tutorial' : r.own_sound?.kind === 'vlog' ? 'vlog' : r.own_sound ? 'dance' : r.voiceover ? 'voice' : r.montage ? 'music' : undefined
}

/** The shots of a finished reel, as the worker saved them (its lib/cardRow.ts) */
interface SavedRow extends Omit<ShotRow, 'edit_id' | 'cards' | 'spare'> { cards: (Omit<Shot, 'url'> & { picture?: string | null })[]; spare: SavedRow['cards'] }
async function savedRow(rows: { id?: unknown; status?: unknown; result?: unknown }[], editId: string): Promise<SavedRow> {
  const edit = rows.find(r => r.id === editId), res = (edit?.result ?? {}) as { cards?: boolean; state_of?: string }
  if (!edit || edit.status !== 'done') fail('Not found', 404)
  if (!res.cards) fail('This reel was made before its shots could be shown.', 409)
  // (a version that changed nothing stands on the one before it)
  const obj = await r2.send(new GetObjectCommand({ Bucket: R2_BUCKET, Key: `pro_edits/${res.state_of ?? editId}/cards.json` })).catch(() => null), text = await obj?.Body?.transformToString().catch(() => null)
  if (!text) fail('The shots of this reel could not be loaded.', 409)
  return JSON.parse(text!) as SavedRow
}
export async function getCards(userId: string, chatId: string, editId: string): Promise<ShotRow> {
  await guardFor(userId)
  const row = await savedRow(await thread(userId, chatId), editId), shown = (some: SavedRow['cards']) => Promise.all(some.map(async ({ picture, ...s }) => ({ ...s, url: await sign(picture) })))
  return { ...row, edit_id: editId, cards: await shown(row.cards), spare: await shown(row.spare) }
}
/** The row as the creator set it: a new version, by the same job and from the same record as a message's change. The worker checks it again
 *  and has the last word (a row that makes no reel leaves the reel as it was, and says why) */
export async function sendCards(userId: string, chatId: string, editId: string, cards: unknown): Promise<{ id: string }> {
  await guardFor(userId)
  const rows = await thread(userId, chatId), busy = 'Wait for this edit to finish, then change its shots.'
  const last = [...rows].reverse().find(r => r.status === 'done')
  if (last && last.id !== editId && rows.some(r => r.id === editId)) fail('The reel has changed since. Here is the newest one: change its shots.', 409)
  const was = await savedRow(rows, editId)
  const known = new Set([...was.cards, ...was.spare].map(c => c.window)), sent = Array.isArray(cards) ? cards.slice(0, 61) as { window?: unknown; place?: unknown }[] : []
  const row = sent.map(c => ({ window: String(c?.window ?? ''), place: c?.place === null || Number.isInteger(c?.place) ? c.place as number | null : -1 }))
  if (row.length > 60 || row.some(c => !known.has(c.window) || c.place === -1 || c.place! >= was.cards.length)) fail('That row of shots could not be read. Load the page again.', 400)
  const noun = was.kind === 'steps' ? 'step' : 'shot', few = was.fewest ?? 3
  if (row.length < few) fail(`A reel needs at least ${few} ${noun}${few === 1 ? '' : 's'}.`, 400)
  if (same(row, rowOf(was.cards))) fail('Nothing was changed.', 400)
  const now = new Set(row.map(c => c.window)), had = was.cards.map(c => c.window), out = had.filter(w => !now.has(w)).length, came = row.filter(c => !had.includes(c.window)).length, stay = row.map(c => c.window).filter(w => had.includes(w)), n = (k: number, what: string) => `${k} ${noun}${k === 1 ? '' : 's'} ${what}`
  const did = [out && n(out, 'out'), came && n(came, 'in'), stay.join() !== had.filter(w => now.has(w)).join() && 'another order'].filter(Boolean).join(', ')
  const ids = (Array.isArray(last!.video_ids) && last!.video_ids.length ? last!.video_ids : [last!.video_id]) as string[], style = `Edited by hand: ${did}`
  return { id: await addVersion(userId, chatId, busy, { ids, prompt: style, parent: editId }, { language: await languageOf(ids[0]), style, cards: row }) }
}

/** The worker's error, said for a person (the details stay in the logs) */
export function friendly(error: string | null): string {
  const e = String(error ?? '')
  // (the worker's own words when they are meant for the person: a video with no one speaking — retrying cannot help)
  if (/anyone speaking in it|no one speaking in it/i.test(e)) return e.replace(/^Error:\s*/, '')
  if (/^(?:Error:\s*)?(?:Your footage is \d|Your voiceover (?:is \d|could not be opened)|You sent only (?:a voice|voices):|There are no words in your voiceover)/.test(e)) return e.replace(/^Error:\s*/, '')
  if (/^(?:Error:\s*)?(?:These clips (?:do not have enough different moments|could not be put together)|There is no song called)/.test(e)) return e.replace(/^Error:\s*/, '')
  if (/None of the clips could be read|A clip was deleted while/i.test(e)) return 'Your clips could not be opened. Check that they play on your phone, then upload them again.'
  if (/^(?:Error:\s*)?We could not finish this edit\./.test(e)) return e.replace(/^Error:\s*/, '')
  if (/The edit to change (?:was not found|is not finished)/i.test(e)) return 'The edit you want to change is not there any more, or is still being made.'
  if (/broke (?:its|their) own rules/i.test(e)) return 'These clips could not be put together this time. Nothing is wrong with them: please try again.'
  if (/took this reading over|Another worker is still reading|timed? ?out|heartbeat|worker (?:stopped|died|restarted)/i.test(e)) return 'It took too long and was stopped. Your clips are safe: please try again.'
  if (/No words in/i.test(e)) return "The video's words couldn't be read. Try again in a minute."
  if (/not set up/i.test(e)) return 'Pro edit is switched off on this server right now.'
  if (/made before changes were possible|story was not saved/i.test(e)) return 'This edit was made before changes were possible: start a new chat with the same videos.'
  if (/Say what to change/i.test(e)) return 'Say what to change.'
  return 'The edit could not be finished. Try again; if it fails again, tell us.'
}
