/**
 * REF_FOLLOW=on: the reel to copy, added on the plan card. Their message spoke of one and none came (the worker's brief.ref_ask), or the video
 * they chose there as the song is it. A new plan is made with it, as with a message under the plan (proEditMore.ts planAgain).
 */
import sql from '@/lib/db'
import { refFollowOn } from './proEdit'
import { checkedReference, fail, guardFor } from './proEditChat'
import { MOST_PLANS } from './proEditMore'

export async function addReel(userId: string, chatId: string, refIn: unknown, roundIn: unknown): Promise<{ id: string; planning: true }> {
  await guardFor(userId)
  if (!refFollowOn() || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(chatId)) fail('Not found', 404)
  const ref = await checkedReference(userId, refIn)
  if (!ref) return fail('The reference video was not found. Add it again.', 400)
  await (await import('./spendLimits')).checkBeforePaidJob(userId, 'pro_edit')
  return sql.begin(async t => {
    const tx = t as unknown as typeof sql
    const [b] = await tx`SELECT status, start FROM pro_edit_briefs WHERE edit_id = ${chatId} AND user_id = ${userId} FOR UPDATE`.catch(e => { if (e?.code === '42P01') return []; throw e })
    if (!b) return fail('Not found', 404)
    if (b.status === 'answered') fail('Your video is being made already. Start a new edit to copy this reel.', 409)
    const was = b.start as { round?: number; reference_key?: string }, round = Number(was.round ?? 0)
    // (sent twice)
    if (b.status === 'reading' && was.reference_key === ref.key) return { id: chatId, planning: true as const }
    if (b.status === 'reading') fail('I am making a new plan. Add your reel when it is here.', 409)
    if (round !== (Number(roundIn ?? 0) || 0)) fail('The plan has changed. Look at the new one, then add your reel.', 409)
    if (round >= MOST_PLANS) fail('This plan has been changed as often as it can be. Start a new edit with your reel.', 409)
    const { reference_song: _s, reference_from: _f, ...start } = b.start as Record<string, unknown>
    Object.assign(start, { reference_key: ref.key, reference_name: ref.name, ...(ref.song !== undefined ? { reference_song: ref.song } : {}), round: round + 1 })
    await tx`UPDATE pro_edit_briefs SET status = 'reading', start = ${tx.json(start as never)}, error = NULL WHERE edit_id = ${chatId}`
    await tx`UPDATE pro_edit_jobs SET status = 'queued', progress = 0, stage = ${tx.json({ text: 'Making a new plan', briefing: true })} WHERE id = ${chatId}`
    await tx`INSERT INTO jobs (type, payload, status) VALUES ('pro_edit', ${tx.json({ ...start, ask_first: true } as never)}, 'queued')`
    return { id: chatId, planning: true as const }
  }) as Promise<{ id: string; planning: true }>
}
