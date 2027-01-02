/**
 * A song added, changed or taken out on the plan card (SONG_PICKS): it goes into the edit that waits (pro_edit_briefs.start, which
 * answerBrief hands to the worker as it stands). No new plan is made and nothing is paid for: the worker only listens to it and says on the
 * card whether it suits (its jobs/pro_brief.ts songOnCard; a worker without that finds a plan that is there already, and does nothing).
 */
import sql from '@/lib/db'
import { fail, guardFor } from './proEditChat'
import { EARLIER } from './proEditMore'
import { judged, planMusic, playsIn, songPicksOn, withUse, type SongFit } from './planMusic'
import { checkedSong, dropSong } from './talkSong'

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, BETWEEN = `\n\n${EARLIER}\n`

/** songIn null: taken out */
export async function setPlanSong(userId: string, chatId: string, songIn: unknown, roundIn: unknown): Promise<{ id: string }> {
  await guardFor(userId)
  if (!songPicksOn() || !UUID.test(chatId)) fail('Not found', 404)
  const song = songIn === null ? null : await checkedSong(userId, songIn)
  if (songIn !== null && !song) fail('Your song was not found. Add it again.', 400)
  const was = await sql.begin(async t => {
    const tx = t as unknown as typeof sql
    // (this row first, as answerBrief and a new plan take it: of two at once, the second sees the first)
    const [b] = await tx`SELECT status, start, brief->'plan' AS plan FROM pro_edit_briefs WHERE edit_id = ${chatId} AND user_id = ${userId} FOR UPDATE`.catch(e => { if (e?.code === '42P01') return []; throw e })
    if (!b) return fail('Not found', 404)
    if (b.status === 'answered') fail('Your video is being made already. Your song can be added when it is ready.', 409)
    if (b.status === 'reading') fail('I am making a new plan. Your song can be added when it is here.', 409)
    const start = { ...(b.start as Record<string, unknown>) }, plays = playsIn(b.plan as Parameters<typeof playsIn>[0])
    if (Number(start.round ?? 0) !== (Number(roundIn ?? 0) || 0)) fail('The plan has changed. Look at the new one, then add your song.', 409)
    if (song && !plays) fail('This video keeps the sound it was filmed with, so your song cannot go in it.', 409)
    const had = start.song_key as string | undefined, said = String(start.style ?? '').split(BETWEEN)
    // (sent twice: it is in, and is being listened to)
    if (had === song?.key) return null
    for (const k of ['song_key', 'song_name', 'style']) delete start[k]
    // (putting it in here says so in words too: what they dance to, or an earlier "no music", is put aside only then. Not where someone talks and
    // nothing was typed: there the words would stand in the place of the look such an edit has by itself)
    const talk = (b.plan as { type?: string }).type === 'talking head'
    const style = withUse(said, !!song && (!talk || said.some(Boolean))).join(BETWEEN)
    Object.assign(start, style ? { style } : {}, song ? { song_key: song.key, song_name: song.name } : {})
    // (what was said of how the last song fits is not about this one)
    await tx`UPDATE pro_edit_briefs SET start = ${tx.json(start as never)}, brief = CASE WHEN jsonb_typeof(brief) = 'object' THEN (brief - 'song_fit') || '{"song_changed": true}'::jsonb ELSE brief END WHERE edit_id = ${chatId}`
    if (song && judged(b.plan as Parameters<typeof judged>[0])) await tx`INSERT INTO jobs (type, payload, status) VALUES ('pro_edit', ${tx.json({ ...start, ask_first: true, song_fit: true } as never)}, 'queued')`
    return had ?? null
  }) as string | null
  if (was) await dropSong(userId, was).catch(e => console.warn('[pro-edit] a song taken out is still stored:', e instanceof Error ? e.message : e))
  return { id: chatId }
}

/** How the song on the card fits, once the worker has heard it. Asked beside the plan, whose pictures would be loaded again */
export async function planSongFit(userId: string, chatId: string): Promise<{ fit: SongFit | null; hearing: boolean }> {
  await guardFor(userId)
  if (!songPicksOn() || !UUID.test(chatId)) fail('Not found', 404)
  const [b] = await sql`SELECT status, start, brief FROM pro_edit_briefs WHERE edit_id = ${chatId} AND user_id = ${userId}`.catch(e => { if (e?.code === '42P01') return []; throw e })
  if (!b) return fail('Not found', 404)
  const song = b.status === 'ready' ? planMusic(b.brief, b.start)?.song : null
  return { fit: song?.fit ?? null, hearing: !!song?.hearing }
}
