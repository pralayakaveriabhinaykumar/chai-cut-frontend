/**
 * Pro edit as a chat (/pro-edit): the creator sends videos and a prompt, gets the edit back, and asks for changes in
 * the next message ("make the captions yellow", "make it 30 seconds") — each change is a new pro edit made from the
 * last one (pro_edit_jobs.parent_id; the worker's jobs/pro_edit.ts restores it and changes only what was asked).
 * A chat is its first edit (the root) and the changes after it. Every finished edit is also a clip the editor opens
 * (result.clip_id), to change any bit by hand.
 *
 * Only where PRO_EDIT=on (QA while it is being built).
 */
import sql from '@/lib/db'
import { r2, R2_BUCKET } from '@/lib/r2'
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3'
import { randomUUID } from 'node:crypto'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { proEditOn } from './proEdit'
import { chatRootOf } from '@/modules/editor/proSimple'
import { manualFromClip, type ClipState } from '@/modules/editor/proManual'

const LANGUAGES: Record<string, string> = {
  te: 'Telugu', hi: 'Hindi', ta: 'Tamil', kn: 'Kannada', ml: 'Malayalam', bn: 'Bengali', mr: 'Marathi',
  gu: 'Gujarati', pa: 'Punjabi', or: 'Odia', ur: 'Urdu', en: 'English',
}
const PROMPT_MAX = 800
const MAX_TAKES = 12

export interface ChatSummary { id: string; title: string; created_at: string; status: string; edits: number }
export interface ChatVideo { id: string; title: string | null; duration_ms: number | null; created_at: string; status: string; words_ready: boolean; thumb_url: string | null }
export interface ChatMessage {
  id: string
  parent_id: string | null
  prompt: string | null
  takes: { id: string; title: string | null }[]
  /** The creator's style reference reel, when one was sent */
  reference_name?: string | null
  /** Every step so far with when it started (the progress card), and the takes' total length (to size the steps) */
  history?: { text: string; at: string }[]
  stage_at?: string | null
  source_s?: number
  status: 'queued' | 'running' | 'done' | 'failed'
  progress: number
  stage: string | null
  error: string | null
  created_at: string
  /** When done */
  video_url?: string | null
  reply?: string | null
  clip_id?: string | null
  changeable?: boolean
  /** The edit screen can open it (the worker saved what is in it: elements.json) */
  editable?: boolean
  length_s?: number | null
  seconds?: number | null
  look?: string | null
}

const fail = (message: string, status: number): never => { throw Object.assign(new Error(message), { status }) }
const guard = () => { if (!proEditOn()) fail('Not found', 404) }
const clean = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, PROMPT_MAX)

const sign = (key?: string | null) => key
  ? getSignedUrl(r2, new GetObjectCommand({ Bucket: R2_BUCKET, Key: key }), { expiresIn: 43200 }).catch(() => null)
  : Promise.resolve(null)

/** The chats (newest first) and the account's videos to send (its projects, newest first) */
export async function listChats(userId: string): Promise<{ chats: ChatSummary[]; videos: ChatVideo[] }> {
  guard()
  const chats = await sql`
    WITH RECURSIVE thread AS (
      SELECT id AS root, id FROM pro_edit_jobs WHERE user_id = ${userId} AND parent_id IS NULL
      UNION ALL SELECT t.root, p.id FROM pro_edit_jobs p JOIN thread t ON p.parent_id = t.id
    )
    SELECT r.id, r.created_at, r.status, coalesce(nullif(r.prompt, ''), v.title, 'Pro edit') AS title,
      (SELECT count(*)::int FROM thread t WHERE t.root = r.id) AS edits
    FROM pro_edit_jobs r LEFT JOIN videos v ON v.id = r.video_id
    WHERE r.user_id = ${userId} AND r.parent_id IS NULL ORDER BY r.created_at DESC LIMIT 60`
  const videos = await sql`
    SELECT v.id, v.title, v.duration_ms, v.created_at, v.status, to_jsonb(v)->>'poster_path' AS poster,
      EXISTS (SELECT 1 FROM transcripts t WHERE t.video_id = v.id AND EXISTS (SELECT 1 FROM transcript_words tw WHERE tw.transcript_id = t.id)) AS words_ready
    FROM videos v WHERE v.user_id = ${userId} AND v.role IS DISTINCT FROM 'asset' AND v.status IN ('ready', 'transcribing', 'uploaded')
    ORDER BY v.created_at DESC LIMIT 40`
  return {
    chats: chats.map(c => ({ id: c.id, title: String(c.title).slice(0, 80), created_at: c.created_at, status: c.status, edits: c.edits })),
    videos: await Promise.all(videos.map(async v => ({
      id: v.id, title: v.title, duration_ms: v.duration_ms, created_at: v.created_at, status: v.status, words_ready: v.words_ready,
      thumb_url: await sign(v.poster as string | null),
    }))),
  }
}

async function ownedTakes(userId: string, ids: string[]) {
  const uniq = [...new Set(ids.filter(t => typeof t === 'string' && UUID.test(t)))].slice(0, MAX_TAKES)
  if (!uniq.length) fail('Add a video first.', 400)
  const rows = await sql`SELECT id, user_id, title, status FROM videos WHERE id = ANY(${uniq})`
  const byId = new Map(rows.map(r => [r.id as string, r]))
  for (const id of uniq) {
    const v = byId.get(id)
    if (!v || v.user_id !== userId) fail('Video not found', 404)
    if (v!.status === 'failed') fail(`"${v!.title ?? 'A video'}" could not be read. Remove it and try again.`, 409)
  }
  return uniq.map(id => byId.get(id)!) as { id: string; title: string | null }[]
}

/** The words of each video are read if they aren't yet (the edit waits for them) */
async function readWords(ids: string[]) {
  const { ensureVideoTranscript } = await import('./transcribe')
  for (const id of ids) {
    const [w] = await sql`SELECT EXISTS (SELECT 1 FROM transcripts t WHERE t.video_id = ${id} AND EXISTS (SELECT 1 FROM transcript_words tw WHERE tw.transcript_id = t.id)) AS ok`
    if (w?.ok) continue
    // (just uploaded: its reading is on its way already)
    const [busy] = await sql`SELECT 1 FROM jobs WHERE type = 'transcribe' AND payload->>'video_id' = ${id} AND status IN ('queued', 'processing') LIMIT 1`
    if (!busy) await ensureVideoTranscript(id).catch(() => null)
  }
}

async function languageOf(videoId: string) {
  const [t] = await sql`SELECT language FROM transcripts WHERE video_id = ${videoId} ORDER BY created_at DESC LIMIT 1`
  return LANGUAGES[String(t?.language ?? 'en').toLowerCase().split(/[-_]/)[0]] ?? 'English'
}

async function queue(payload: Record<string, unknown>) {
  await sql`INSERT INTO jobs (type, payload, status) VALUES ('pro_edit', ${sql.json(payload as never)}, 'queued')`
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
const refPrefix = (userId: string) => `pro_edit_refs/${userId}/`

/** Where the browser puts a style reference reel (a signed upload straight to storage: no reading, no credits) */
export async function referenceUpload(userId: string, name: string, type: string, size: number): Promise<{ key: string; url: string }> {
  guard()
  if (!/^video\//.test(type)) fail('Choose a video for the reference.', 400)
  if (!(size > 0) || size > REF_MAX_BYTES) fail('The reference video must be under 300 MB.', 400)
  const ext = (String(name).match(/\.(mp4|mov|m4v|webm)$/i)?.[1] ?? 'mp4').toLowerCase()
  const key = `${refPrefix(userId)}${randomUUID()}.${ext}`
  const url = await getSignedUrl(r2, new PutObjectCommand({ Bucket: R2_BUCKET, Key: key, ContentType: type }), { expiresIn: 3600 })
  return { key, url }
}

const clipPrefix = (userId: string) => `pro_edit_clips/${userId}/`
/** Where the browser puts the creator's own clip for a B-roll shot (Edit video: "Use my clip"; a signed upload) */
export async function clipUpload(userId: string, name: string, type: string, size: number): Promise<{ key: string; url: string }> {
  guard()
  if (!/^video\//.test(type)) fail('Choose a video clip.', 400)
  if (!(size > 0) || size > REF_MAX_BYTES) fail('The clip must be under 300 MB.', 400)
  const ext = (String(name).match(/\.(mp4|mov|m4v|webm)$/i)?.[1] ?? 'mp4').toLowerCase()
  const key = `${clipPrefix(userId)}${randomUUID()}.${ext}`
  const url = await getSignedUrl(r2, new PutObjectCommand({ Bucket: R2_BUCKET, Key: key, ContentType: type }), { expiresIn: 3600 })
  return { key, url }
}

/** A reference sent with a new edit: this account's own upload, there in storage */
async function checkedReference(userId: string, ref: unknown): Promise<{ key: string; name: string } | null> {
  const r = (ref && typeof ref === 'object' ? ref : null) as { key?: unknown; name?: unknown } | null
  if (!r || typeof r.key !== 'string') return null
  if (!r.key.startsWith(refPrefix(userId)) || r.key.includes('..')) fail('Reference not found.', 404)
  const head = await r2.send(new HeadObjectCommand({ Bucket: R2_BUCKET, Key: r.key })).catch(() => null)
  if (!head) fail('The reference video did not finish uploading. Add it again.', 409)
  return { key: r.key, name: clean(r.name).slice(0, 80) || 'Reference reel' }
}

/** A new chat: these videos (in order: several are edited into one) and what to make of them */
export async function startChat(userId: string, takeIds: string[], prompt: string, contactIn?: unknown, referenceIn?: unknown): Promise<{ id: string }> {
  guard()
  const takes = await ownedTakes(userId, takeIds)
  await readWords(takes.map(t => t.id))
  const style = clean(prompt)
  const language = await languageOf(takes[0].id)
  const about = `${language}, one speaker talking to camera${takes.length > 1 ? ` (${takes.length} takes)` : ''}${takes[0].title ? `: ${takes[0].title}` : ''}`
  const ids = takes.map(t => t.id)
  const reference = await checkedReference(userId, referenceIn)
  const [job] = await sql`INSERT INTO pro_edit_jobs (video_id, user_id, prompt, video_ids)
    VALUES (${ids[0]}, ${userId}, ${style || null}, ${sql.json(ids as never)}) RETURNING id`
  const contact = cleanContact(contactIn)
  await queue({ pro_edit_job_id: job.id, video_id: ids[0], user_id: userId, language, about, ...(style ? { style } : {}), ...(ids.length > 1 ? { video_ids: ids } : {}), ...(contact ? { contact } : {}),
    ...(reference ? { reference_key: reference.key, reference_name: reference.name } : {}) })
  return { id: job.id as string }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function thread(userId: string, chatId: string) {
  if (!UUID.test(chatId)) fail('Not found', 404)
  const rows = await sql`
    WITH RECURSIVE t AS (
      SELECT p.*, 0 AS depth FROM pro_edit_jobs p WHERE p.id = ${chatId} AND p.user_id = ${userId} AND p.parent_id IS NULL
      UNION ALL SELECT p.*, t.depth + 1 FROM pro_edit_jobs p JOIN t ON p.parent_id = t.id
    )
    SELECT t.id, t.parent_id, t.video_id, t.status, t.progress, t.stage->>'text' AS stage, t.stage AS stage_json, t.error, t.result, t.created_at,
      (SELECT payload->>'reference_name' FROM jobs WHERE type = 'pro_edit' AND payload->>'pro_edit_job_id' = t.id::text ORDER BY created_at DESC LIMIT 1) AS reference_name,
      coalesce(t.prompt, (SELECT payload->>'style' FROM jobs WHERE type = 'pro_edit' AND payload->>'pro_edit_job_id' = t.id::text ORDER BY created_at DESC LIMIT 1)) AS prompt,
      coalesce(t.video_ids, (SELECT payload->'video_ids' FROM jobs WHERE type = 'pro_edit' AND payload->>'pro_edit_job_id' = t.id::text ORDER BY created_at DESC LIMIT 1)) AS video_ids
    FROM t ORDER BY t.created_at`
  if (!rows.length) fail('Not found', 404)
  return rows
}

/** A chat's messages: each edit with what was asked, how far it is, and when done the video and the answer */
export async function getChat(userId: string, chatId: string): Promise<{ id: string; messages: ChatMessage[] }> {
  guard()
  const rows = await thread(userId, chatId)
  const allIds = [...new Set(rows.flatMap(r => (Array.isArray(r.video_ids) && r.video_ids.length ? r.video_ids : [r.video_id]) as string[]))]
  const vids = await sql`SELECT id, title, duration_ms FROM videos WHERE id = ANY(${allIds})`
  const titles = new Map(vids.map(v => [v.id as string, v.title as string | null]))
  const lengthMs = new Map(vids.map(v => [v.id as string, Number(v.duration_ms ?? 0)]))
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
    if (r.status === 'done') {
      m.video_url = await sign(res.final_key)
      m.reply = res.reply ?? null
      m.clip_id = res.clip_id ?? null
      m.changeable = res.changeable !== false && !!res.final_key
      m.editable = res.editable === true
      m.length_s = res.length_s ?? null
      m.seconds = res.seconds ?? null
      m.look = res.look?.name ?? null
    }
    return m
  }))
  return { id: chatId, messages }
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
export async function sendChange(userId: string, chatId: string, prompt: string): Promise<{ id: string; kept: boolean; notKept: string[]; older: boolean }> {
  guard()
  const change = clean(prompt)
  if (!change) fail('Say what to change.', 400)
  const rows = await thread(userId, chatId)
  if (rows.some(r => r.status === 'queued' || r.status === 'running')) fail('Wait for this edit to finish, then ask for the change.', 409)
  const last = [...rows].reverse().find(r => r.status === 'done')
  if (!last) fail('There is no finished edit to change yet. Start a new one.', 409)
  if ((last!.result as { changeable?: boolean } | null)?.changeable === false) fail('This edit was made before changes were possible: start a new chat with the same videos.', 409)
  const ids = (Array.isArray(last!.video_ids) && last!.video_ids.length ? last!.video_ids : [last!.video_id]) as string[]
  const language = await languageOf(ids[0])
  const [v] = await sql`SELECT title FROM videos WHERE id = ${ids[0]}`
  const about = `${language}, one speaker talking to camera${ids.length > 1 ? ` (${ids.length} takes)` : ''}${v?.title ? `: ${v.title}` : ''}`
  // (what the creator changed by hand in this version's clip goes with the change: kept, not lost — spec 008 stage 7)
  const hand = await handEditsOf(userId, last! as unknown as { id: string; result: unknown })
    .catch(e => { console.warn('[pro-edit] hand edits not read:', e instanceof Error ? e.message : e); return { manual: {} as ManualEdits, notKept: [] as string[], older: false } })
  const kept = Object.keys(hand.manual).length > 0
  const [job] = await sql`INSERT INTO pro_edit_jobs (video_id, user_id, prompt, video_ids, parent_id)
    VALUES (${ids[0]}, ${userId}, ${change}, ${sql.json(ids as never)}, ${last!.id}) RETURNING id`
  await queue({ pro_edit_job_id: job.id, video_id: ids[0], user_id: userId, language, about, style: change, parent_id: last!.id,
    ...(kept ? { manual: hand.manual } : {}), ...(ids.length > 1 ? { video_ids: ids } : {}) })
  return { id: job.id as string, kept, notKept: hand.notKept, older: hand.older }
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
export async function getElements(userId: string, chatId: string, editId: string): Promise<{ edit_id: string; video_url: string | null; elements: Elements }> {
  guard()
  const rows = await thread(userId, chatId)
  const edit = rows.find(r => r.id === editId)
  if (!edit || edit.status !== 'done') fail('Not found', 404)
  const res = (edit!.result ?? {}) as { final_key?: string; editable?: boolean }
  if (!res.editable) fail('This edit was made before the edit screen existed: ask for the change in the chat instead.', 409)
  const obj = await r2.send(new GetObjectCommand({ Bucket: R2_BUCKET, Key: `pro_edits/${editId}/elements.json` })).catch(() => null)
  const text = await obj?.Body?.transformToString().catch(() => null)
  if (!text) fail('This edit cannot be opened in the edit screen.', 409)
  return { edit_id: editId, video_url: await sign(res.final_key), elements: JSON.parse(text!) as Elements }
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
  guard()
  const manual = cleanManual(manualIn)
  if (!Object.keys(manual).length) fail('Nothing was changed.', 400)
  // the creator's own clips: this account's uploads, finished
  for (const b of manual.broll ?? []) {
    if (!b.own_key) continue
    if (!b.own_key.startsWith(clipPrefix(userId)) || b.own_key.includes('..')) fail('Clip not found.', 404)
    const head = await r2.send(new HeadObjectCommand({ Bucket: R2_BUCKET, Key: b.own_key })).catch(() => null)
    if (!head) fail('A clip did not finish uploading. Add it again.', 409)
  }
  const rows = await thread(userId, chatId)
  if (rows.some(r => r.status === 'queued' || r.status === 'running')) fail('Wait for this edit to finish, then make your changes.', 409)
  const base = rows.find(r => r.id === editId)
  if (!base || base.status !== 'done') fail('Not found', 404)
  if (!(base!.result as { editable?: boolean } | null)?.editable) fail('This edit cannot be opened in the edit screen.', 409)
  const ids = (Array.isArray(base!.video_ids) && base!.video_ids.length ? base!.video_ids : [base!.video_id]) as string[]
  const language = await languageOf(ids[0])
  const parts = [manual.captions?.length && `${manual.captions.length} caption${manual.captions.length === 1 ? '' : 's'}`,
    manual.graphics?.length && `${manual.graphics.length} graphic${manual.graphics.length === 1 ? '' : 's'}`,
    manual.broll?.length && 'B-roll', manual.music && 'music', manual.end_card && 'end card'].filter(Boolean)
  const label = `Edited by hand: ${parts.join(', ')}`
  const [job] = await sql`INSERT INTO pro_edit_jobs (video_id, user_id, prompt, video_ids, parent_id)
    VALUES (${ids[0]}, ${userId}, ${label}, ${sql.json(ids as never)}, ${base!.id}) RETURNING id`
  await queue({ pro_edit_job_id: job.id, video_id: ids[0], user_id: userId, language, parent_id: base!.id, manual, ...(ids.length > 1 ? { video_ids: ids } : {}) })
  return { id: job.id as string }
}

/** The worker's error, said for a person (the details stay in the logs) */
function friendly(error: string | null): string {
  const e = String(error ?? '')
  // (the worker's own words when they are meant for the person: a video with no one speaking — retrying cannot help)
  if (/anyone speaking in it|no one speaking in it/i.test(e)) return e.replace(/^Error:\s*/, '')
  if (/No words in/i.test(e)) return "The video's words couldn't be read. Try again in a minute."
  if (/not set up/i.test(e)) return 'Pro edit is switched off on this server right now.'
  if (/made before changes were possible|story was not saved/i.test(e)) return 'This edit was made before changes were possible: start a new chat with the same videos.'
  if (/Say what to change/i.test(e)) return 'Say what to change.'
  return 'The edit could not be finished. Try again; if it fails again, tell us.'
}
