import type { z } from 'zod'
import sql from '@/lib/db'
import { cleanAlt, isAiAlt } from '@/lib/aiBrolls'
import { droppedShots, logFeedback, remakeStatus, startRemake, stockForShot } from '@/server/services/aiBrollActions'
import { importReelPhoto, suggestBrolls } from '@/server/services/aiBrolls'
import { importStock } from '@/server/services/stock'
import type { BrollLevel } from '@/server/services/brollPick'
import type { BrollFeedbackBody, BrollFileBody, BrollRemakeBody, BrollsBody, BrollStockBody, MediaFile } from './contract'
import { PLAY_SECONDS, sign } from './clips'
import { ID, mine, notFound } from './edit'

// The phone's AI B-roll: the website's own picking, for one's own clips, without Pixabay and Pexels (Khusheel, 5 Dec 2026)
const own = async (userId: string, clipId: string) => { if (!ID.test(clipId)) throw notFound(); await mine(userId, clipId) }
const no = (message: string, status: number) => Object.assign(new Error(message), { status, code: status === 404 ? 'not_found' : 'bad_request' })

export async function brolls(userId: string, clipId: string, b: z.infer<typeof BrollsBody>) {
  await own(userId, clipId)
  const found = await suggestBrolls(userId, clipId, b.words, b.start_ms, b.end_ms, b.level as BrollLevel, true)
  // (a picture the clip's note can't keep is no choice: the pick is found again among those left)
  return { suggestions: found.map(s => {
    const pick = s.at === null ? undefined : s.alts[s.at]?.ref, alts = s.alts.flatMap(a => cleanAlt(a) ?? []), at = alts.findIndex(a => a.ref === pick)
    return { ...s, alts, at: at < 0 ? null : at }
  }) }
}
export async function leftOut(userId: string, clipId: string) {
  await own(userId, clipId)
  return { dropped: await droppedShots(userId, clipId) }
}
export async function stock(userId: string, clipId: string, b: z.infer<typeof BrollStockBody>) {
  await own(userId, clipId)
  return { alts: (await stockForShot(userId, clipId, { ...b, indian: true }, true)).flatMap(a => cleanAlt(a) ?? []) }
}
/** A picture that was found, made a file of theirs that can go on the clip */
export async function brollFile(userId: string, clipId: string, b: z.infer<typeof BrollFileBody>): Promise<z.infer<typeof MediaFile>> {
  await own(userId, clipId)
  if (isAiAlt(b)) {
    const [v] = await sql<{ id: string; title: string | null; storage_path: string; duration_ms: number | null }[]>`SELECT id, title, storage_path, duration_ms FROM videos WHERE id = ${b.ref.slice(3)} AND user_id = ${userId} AND storage_path IS NOT NULL`
    if (!v) throw no('That picture is gone. Make it again.', 404)
    return { kind: 'video', id: v.id, name: v.title ?? 'AI picture', url: await sign(v.storage_path, PLAY_SECONDS), durationMs: v.duration_ms }
  }
  if (/^(wikimedia|unsplash):/.test(b.ref)) {
    const p = await importReelPhoto(userId, b.ref, b.focusX ?? null)
    return { kind: 'image', id: p.storage_path, name: b.title || 'Photo', url: p.preview_url, durationMs: null }
  }
  if (!b.ref.startsWith('coverr:')) throw no('This picture can’t be used in the app. Choose another.', 400)
  // (importStock takes Pixabay's and Pexels' addresses too)
  if (!/^https:\/\/([\w-]+\.)*coverr\.co\//.test(b.url)) throw no('This picture can’t be used in the app. Choose another.', 400)
  const v = await importStock(userId, b)
  return { kind: 'video', id: v.video_id, name: v.title, url: v.url, durationMs: null }
}
export async function remake(userId: string, clipId: string, b: z.infer<typeof BrollRemakeBody>) {
  await own(userId, clipId)
  if (b.shot.photo) throw no('A real place is shown only in a real photo: use Find more.', 400)
  return startRemake(userId, clipId, b.part, b.shot, b.note)
}
export async function remade(userId: string, clipId: string, id: string) {
  await own(userId, clipId)
  const { status, video_id, prompt, message } = await remakeStatus(userId, id)
  return { status, videoId: video_id, prompt, message }
}
export async function told(userId: string, clipId: string, b: z.infer<typeof BrollFeedbackBody>) {
  await own(userId, clipId)
  await logFeedback(userId, clipId, b)
  return { ok: true as const }
}
