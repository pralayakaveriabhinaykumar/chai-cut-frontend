/**
 * The creator's own song with a talking head Pro edit (the worker's lib/talkSong.ts): uploaded from the chat to pro_edit_songs/<user>/,
 * handed over with the edit (song_key, song_name) and deleted by the worker once the edit holds it, in pro_edits/<edit>/run.tar.
 *
 * What is never used is deleted when it is taken off or the page is left, else a day later when the same person adds another
 * (sweepSongs), else with the account.
 */
import { randomUUID } from 'node:crypto'
import { ListObjectsV2Command } from '@aws-sdk/client-s3'
import sql from '@/lib/db'
import { r2, R2_BUCKET } from '@/lib/r2'
import { checkSongFile, SONG_MAX_BYTES } from '@/lib/songRules'
import { r2UploadStore } from './directUploadsR2'
import { mayProEdit } from './proEditAccess'
import { songFor, talkSongOn } from './proEdit'
import type { ManualEdits } from './proEditChat'

export { songFor, talkSongOn }
const fail = (message: string, status: number): never => { throw Object.assign(new Error(message), { status }) }
const folder = (userId: string) => `pro_edit_songs/${userId}/`
/** An upload of this person's own, by a name this server gave it */
const isTheirs = (userId: string, key: unknown): key is string => typeof key === 'string' && !!userId && key.startsWith(folder(userId)) && /^[0-9a-f-]{36}\.[a-z0-9]{2,5}$/.test(key.slice(folder(userId).length))

/** Where the browser puts the song (a signed upload: this type, this size, nothing else) */
export async function songUpload(userId: string, name: string, size: number, type = ''): Promise<{ key: string; url: string; headers: Record<string, string> }> {
  if (!talkSongOn() || !await mayProEdit(userId)) fail('Not found', 404)
  const f = checkSongFile({ name, type, size })
  if (!f.ok) return fail(f.error, f.status)
  void sweepSongs(userId)
  const key = `${folder(userId)}${randomUUID()}.${f.ext}`
  return { key, url: await r2UploadStore.signPut(key, f.type, size, 3600), headers: { 'Content-Type': f.type } }
}

/** A song sent with a message: this account's own upload, there in storage. Null: none (or the switch is off) */
export async function checkedSong(userId: string, songIn: unknown): Promise<{ key: string; name: string } | null> {
  if (!talkSongOn() || !songIn || typeof songIn !== 'object') return null
  const { key, name } = songIn as { key?: unknown; name?: unknown }
  if (!isTheirs(userId, key)) return fail('Your song was not found. Add it again.', 404)
  const there = await r2UploadStore.head(key)
  if (!there) return fail('Your song is not here any more. Add it again.', 409)
  if (!(there.size > 0) || there.size > SONG_MAX_BYTES) { await r2UploadStore.remove(key).catch(() => {}); fail('This file is too large. A song can be up to 200 MB. Choose a smaller file.', 413) }
  return { key, name: String(name ?? '').replace(/[\s\p{Cc}<>"]+/gu, ' ').trim().slice(0, 80) || 'Your song' }
}

/** They send a song now: the music they muted in the editor before does not mute it, and the one they picked there makes way */
export function withoutMute(manual: ManualEdits): ManualEdits {
  if (!manual.music) return manual
  const { on, file_key: _was, ...left } = manual.music, { music: _music, ...rest } = manual, music = { ...left, ...(on ? { on } : {}) }
  return Object.keys(music).length ? { ...rest, music } : rest
}

/** The worker's reasons (its SongWhy), when its reply does not have them */
const WHY = new Map([
  ['unreadable', 'I could not open it. Send it as MP3, M4A or WAV.'], ['no_sound_track', 'The video has no sound in it.'], ['silent', 'I could not hear anything in it: it is silent.'],
  ['too_short', 'It is too short. Send one of at least 6 seconds.'], ['too_long', 'It is longer than 15 minutes. Send only the song.'],
  ['too_noisy', 'It is mostly noise. Send the song itself, not a recording of it playing.'], ['not_found', 'It did not reach me. Add it again.'],
])
export interface SongShown { /** The song that came with this message */ sent?: string; /** The one that plays in the finished video */ playing?: string; problem?: string }
/** What a message shows of the song. Undefined: nothing to say */
export function songShown(sent: string | null, result: unknown, kind?: string, done = true): SongShown | undefined {
  const r = (result ?? {}) as { reply?: unknown; song?: { name?: unknown; on?: unknown; problem?: unknown } | null }, out: SongShown = sent ? { sent } : {}
  if (done) {
    if (r.song?.on === true) out.playing = String(r.song.name || 'Your song')
    if (sent && kind && !songFor(kind)) out.problem = 'Your song was not used. Your own song works only when someone talks to the camera.'
    else if (r.song?.problem) out.problem = /\bsong\b[^.]*\byou sent\b|\byou sent\b[^.]*\bsong\b/i.test(String(r.reply ?? '')) ? 'Your song was not used.' : `Your song was not used. ${WHY.get(String(r.song.problem)) ?? WHY.get('unreadable')}`
    else if (sent && !out.playing) out.problem = 'Your song was not used in this edit.'
  }
  return Object.keys(out).length ? out : undefined
}

const noTable = (e: unknown) => { if ((e as { code?: string })?.code === '42P01') return []; throw e }
/** Of these uploads, those an edit still needs: it waits, is being made, or waits for its questions to be answered */
async function needed(keys: string[]): Promise<Set<string>> {
  if (!keys.length) return new Set()
  // (a job for the plan card is no reason to keep one: the plan says itself, below, which song it has now)
  const jobs = await sql`SELECT j.payload->>'song_key' AS key FROM jobs j LEFT JOIN pro_edit_jobs p ON p.id::text = j.payload->>'pro_edit_job_id'
    WHERE j.type = 'pro_edit' AND j.payload->>'song_key' = ANY(${keys}) AND j.payload->>'ask_first' IS NULL AND (p.status IN ('queued', 'running') OR j.status IN ('queued', 'processing'))`
  const asking = await sql`SELECT b.start->>'song_key' AS key FROM pro_edit_briefs b JOIN pro_edit_jobs p ON p.id = b.edit_id WHERE b.start->>'song_key' = ANY(${keys}) AND p.status IN ('queued', 'running')`.catch(noTable)
  return new Set([...jobs, ...asking].map(r => r.key as string))
}

/** Taken off before it was sent, or the page left */
export async function dropSong(userId: string, key: unknown): Promise<void> {
  if (!talkSongOn() || !isTheirs(userId, key) || !await mayProEdit(userId)) return fail('Not found', 404)
  if (!(await needed([key])).has(key)) await r2UploadStore.remove(key)
}

async function stored(prefix: string): Promise<{ key: string; at: number }[]> {
  const out: { key: string; at: number }[] = []
  for (let token: string | undefined, more = true; more;) {
    const page = await r2.send(new ListObjectsV2Command({ Bucket: R2_BUCKET, Prefix: prefix, ContinuationToken: token }))
    for (const o of page.Contents ?? []) if (o.Key) out.push({ key: o.Key, at: o.LastModified?.getTime() ?? NaN })
    token = page.NextContinuationToken; more = !!page.IsTruncated && !!token
  }
  return out
}
const DAY = 86_400_000
/** This person's uploads that were left behind: a day old and no edit needs them. Never in the way of anything */
export async function sweepSongs(userId: string, { now = Date.now(), list = () => stored(folder(userId)) }: { now?: number; list?: () => Promise<{ key: string; at: number }[]> } = {}): Promise<void> {
  try {
    const old = (await list()).filter(o => now - o.at > DAY && isTheirs(userId, o.key)).map(o => o.key), keep = await needed(old)
    for (const k of old) if (!keep.has(k)) await r2UploadStore.remove(k)
  } catch (e) { console.warn('[pro-edit] songs left behind not cleared:', e instanceof Error ? e.message : e) }
}

/** The edits that begin with these videos (they go when the video goes) and have had a song: theirs, and the uploads they came with */
async function editsWithSongs(userId: string, videoIds: string[] | null): Promise<{ edits: string[]; uploads: string[] }> {
  const rows = await sql<{ id: string; video_id: string; has: boolean; key: string | null }[]>`
    SELECT p.id, p.video_id, coalesce(jsonb_typeof(p.result->'song') = 'object', false) AS has, j.payload->>'song_key' AS key
    FROM pro_edit_jobs p LEFT JOIN jobs j ON j.type = 'pro_edit' AND j.payload->>'pro_edit_job_id' = p.id::text AND j.payload ? 'song_key'
    WHERE p.user_id = ${userId} ${videoIds ? sql`AND p.video_id = ANY(${videoIds}::uuid[])` : sql``}`
  // (a later version has the song of the one before it, whatever its own row says)
  const with_ = new Set(rows.filter(r => r.has || r.key).map(r => r.video_id))
  return { edits: [...new Set(rows.filter(r => with_.has(r.video_id)).map(r => r.id))], uploads: [...new Set(rows.map(r => r.key).filter(k => isTheirs(userId, k)))] }
}
const none = (what: string) => (e: unknown): string[] => { if ((e as { code?: string })?.code !== '42P01') console.error(`[pro-edit] songs of a deleted ${what} not found:`, e instanceof Error ? e.message : e); return [] }

/** For videos about to be deleted: the song as it was sent, and what each edit is changed from (it holds the song, and no edit is left to
 *  change). A reel opened in the editor is a video of its own and keeps its sound. Whatever the switch says now */
export async function songKeysOfVideos(userId: string, videoIds: string[]): Promise<string[]> {
  return editsWithSongs(userId, videoIds).then(({ edits, uploads }) => [...uploads, ...edits.map(id => `pro_edits/${id}/run.tar`)]).catch(none('video'))
}
/** For an account about to be deleted: every upload, and all that its edits with a song kept */
export async function songKeysOfAccount(userId: string): Promise<string[]> {
  const under = (prefix: string) => stored(prefix).then(all => all.map(o => o.key)).catch(none('account'))
  const { edits } = await editsWithSongs(userId, null).catch(e => ({ edits: none('account')(e) })), keys = await under(folder(userId))
  for (const id of edits) keys.push(...await under(`pro_edits/${id}/`))
  return keys
}
