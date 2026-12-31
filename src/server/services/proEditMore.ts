/**
 * CHAT_MORE=on: the box of a Pro edit chat stays open while something is made.
 *   The plan is on the screen, or being made: what they write goes to their first message and the plan is made again (the newest words first:
 *   they win). The clips are not read again. `start.round` says which plan it is; "Go" is for the one that was on the screen.
 *   A video is being made: what they write is kept here and sent as the next change once the video is there (sendWaiting: by the
 *   sweep, so also with the page closed), through sendChange as if they typed it then. Exactly once: it is struck off in the same
 *   transaction that makes the new version. What cannot be sent (the video failed, a question is open, …) is kept and shown with the reason.
 * Off: every message goes to sendChange, as before, and this table is never looked at.
 */
import sql from '@/lib/db'
import { approves } from '@/app/pro-edit/approves'
import { MOST, tooLong, tidy } from '@/app/pro-edit/message'
import { answerBrief, cleanAnswers, fail, guard, sendChange, stillSaving, thread } from './proEditChat'
import { proEditOn } from './proEdit'
import { askedIn } from './proEditTalkCards'
import { planMoreOn } from './planMore'
import { checkedSong } from './talkSong'
import { songPicksOn, USE, withUse } from './planMusic'

export const chatMoreOn = () => proEditOn() && (process.env.CHAT_MORE ?? '').trim().toLowerCase() === 'on'
type Tx = typeof sql

/** Between two messages, the newest above (the worker reads it: its lib/planAgain.ts EARLIER, keep them the same) */
export const EARLIER = 'Before that I said this (where the two do not agree, what is above counts):'
/** New plans for one edit; and after the first two, only while the edit has the money left to be made well (its ceiling is ₹90, the worker's lib/editSpend.ts; in millionths of a dollar) */
export const MOST_PLANS = 10
export const PLAN_MONEY = 400_000
const MOST_WAITING = 10
const most = () => planMoreOn() ? MOST : 800

let ready: Promise<unknown> | null = null
/** state: plan (part of the plan's prompt), waiting, held (kept, for them to send again or remove; why), sent (edit_id: in that version). waits_for: the version being made when it was written */
export const makeSaid = (db: Tx): Promise<unknown> => db.begin(async tx => {
  // (IF NOT EXISTS alone fails when several copies of the site make it at one moment)
  await tx`SELECT pg_advisory_xact_lock(hashtext('make pro_edit_said'))`
  if ((await tx`SELECT to_regclass('pro_edit_said') AS t`)[0].t) return
  await tx`CREATE TABLE IF NOT EXISTS pro_edit_said (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    chat_id uuid NOT NULL REFERENCES pro_edit_jobs(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    text text NOT NULL,
    state text NOT NULL CHECK (state IN ('plan', 'waiting', 'held', 'sent')),
    waits_for uuid,
    why text,
    tries int NOT NULL DEFAULT 0,
    edit_id uuid,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
  )`
  await tx`CREATE INDEX IF NOT EXISTS pro_edit_said_chat_idx ON pro_edit_said (chat_id, created_at)`
  await tx`CREATE INDEX IF NOT EXISTS pro_edit_said_waiting_idx ON pro_edit_said (created_at) WHERE state = 'waiting'`
})
const ensureSaid = () => ready ??= makeSaid(sql).catch(e => { ready = null; throw e })

const fits = (s: string) => { const no = tooLong(s, most()); if (no) fail(no, 400); return s }
const together = (s: string, what: string) => { if (tooLong(s, most())) fail(`${what} is longer than the ${most()} characters I can read. Say it shorter.`, 400); return s }
/** Several messages sent as one, in their order */
const joined = (texts: string[]) => texts.length < 2 ? texts.join('') : texts.map(t => /[.!?।…]$/.test(t) ? t : `${t}.`).join(planMoreOn() ? '\n' : ' ')

type Row = Awaited<ReturnType<typeof thread>>[number]
const busy = (rows: readonly Row[]) => rows.find(r => r.status === 'queued' || r.status === 'running')
const lastDone = (rows: readonly Row[]) => [...rows].reverse().find(r => r.status === 'done')
const saving = (rows: readonly Row[]) => { const l = lastDone(rows); return !!l && stillSaving(l.result, l.created_at) }

interface PlanRow { status: string; round: number; brief: Parameters<typeof cleanAnswers>[0] }
async function planOf(userId: string, chatId: string, rows: readonly Row[]): Promise<PlanRow | null> {
  if (rows.length > 1 || !busy(rows)) return null
  const [b] = await sql`SELECT status, brief, coalesce((start->>'round')::int, 0) AS round FROM pro_edit_briefs WHERE edit_id = ${chatId} AND user_id = ${userId}`.catch(e => { if (e?.code === '42P01') return []; throw e })
  // (a worker without the brief makes the edit at once: its own steps are on the row)
  if (!b || b.status === 'answered' || (b.status === 'reading' && !(rows[0].stage_json as { briefing?: boolean } | null)?.briefing)) return null
  return b as unknown as PlanRow
}

/** What they typed, wherever the chat is. song: with a new plan or a finished edit; answers: what is tapped on the plan */
export async function sendMessage(userId: string, chatId: string, prompt: string, songIn?: unknown, answersIn?: unknown): Promise<object> {
  if (!chatMoreOn()) return sendChange(userId, chatId, prompt, songIn)
  guard()
  await ensureSaid()
  for (let again = 2; ; again--) {
    const rows = await thread(userId, chatId), plan = await planOf(userId, chatId, rows)
    if (plan) {
      const yes = songIn ? null : approves(prompt), a = (answersIn && typeof answersIn === 'object' ? answersIn : {}) as Record<string, unknown>
      if (yes && plan.status === 'reading') return fail('The plan is not ready yet. You can say yes when it is here.', 409)
      if (yes === 'yes' && plan.brief?.questions.length) return fail('Tap your answer on the plan. To start, press its button or write "go".', 409)
      if (yes) return { ...await answerBrief(userId, chatId, { ...a, round: a.round ?? plan.round }), started: true }
      if (await planAgain(userId, chatId, prompt, songIn, a)) return { id: chatId, planning: true }
      // ("Go" was pressed in the same moment: the edit is being made, and this waits for it)
      if (again) continue
    }
    if (!busy(rows) && !saving(rows) && !(await waitingOf(chatId)).length) return sendChange(userId, chatId, prompt, songIn)
    if (busy(rows) && approves(prompt)) return fail('Your video is being made already.', 409)
    if (songIn) return fail('Your song can be added when this video is ready.', 409)
    return keep(userId, chatId, prompt)
  }
}

/** False: the edit has begun meanwhile */
async function planAgain(userId: string, chatId: string, prompt: string, songIn: unknown, answers: Record<string, unknown>): Promise<boolean> {
  const song = await checkedSong(userId, songIn), said = fits(tidy(prompt)) || (song ? 'Use my song.' : '')
  if (!said) fail('Say what to change in the plan.', 400)
  await (await import('./spendLimits')).checkBeforePaidJob(userId, 'pro_edit')
  return sql.begin(async t => {
    const tx = t as unknown as Tx
    // (the plan's row first, as answerBrief takes it: of the two, one is first and the other sees it)
    const [b] = await tx`SELECT status, start, brief, answers FROM pro_edit_briefs WHERE edit_id = ${chatId} AND user_id = ${userId} FOR UPDATE`
    if (!b || b.status === 'answered') return false
    const before = (await tx`SELECT text FROM pro_edit_said WHERE chat_id = ${chatId} AND state = 'plan' ORDER BY created_at`).map(r => r.text as string)
    // (sent twice)
    if (b.status === 'reading' && !song && before.at(-1) === said) return true
    const [root] = await tx`SELECT prompt, (result->>'cost_micro_usd')::float8 AS cost FROM pro_edit_jobs WHERE id = ${chatId}`
    if (before.length >= MOST_PLANS || (before.length >= 2 && Number(root.cost ?? 0) >= PLAN_MONEY)) fail('This plan has been changed as often as it can be. Press the button to make the video, then ask for changes to it.', 409)
    const turns = [said, ...before.reverse(), ...(root.prompt ? [root.prompt as string] : [])], was = b.start as { style?: string; song_key?: string }
    // (a song put in on the plan card, in place of what they dance to, or taken out there: the new plan is told the same)
    const told = !songPicksOn() || said === USE ? turns : withUse(turns, !!(song || was.song_key) && !!was.style?.split(`\n\n${EARLIER}\n`).includes(USE), 1)
    const style = together(told.join(`\n\n${EARLIER}\n`), 'All you have said about this plan')
    const start = { ...(b.start as object), style, round: Number((b.start as { round?: number }).round ?? 0) + 1, ...(song ? { song_key: song.key, song_name: song.name } : {}) }
    await tx`INSERT INTO pro_edit_said (chat_id, user_id, text, state) VALUES (${chatId}, ${userId}, ${said}, 'plan')`
    // (the plan they saw stays until the new one takes its place: the worker reads what their words point at)
    const tapped = b.status === 'reading' ? b.answers : cleanAnswers(b.brief as PlanRow['brief'], answers)
    await tx`UPDATE pro_edit_briefs SET status = 'reading', start = ${tx.json(start as never)}, answers = ${tapped ? tx.json(tapped as never) : null}, error = NULL WHERE edit_id = ${chatId}`
    await tx`UPDATE pro_edit_jobs SET status = 'queued', progress = 0, stage = ${tx.json({ text: 'Making a new plan', briefing: true })} WHERE id = ${chatId}`
    await tx`INSERT INTO jobs (type, payload, status) VALUES ('pro_edit', ${tx.json({ ...start, ask_first: true } as never)}, 'queued')`
    return true
  }) as Promise<boolean>
}

const waitingOf = (chatId: string, q = sql) => q`SELECT id, text, waits_for, tries, created_at < now() - interval '1 day' AS old FROM pro_edit_said WHERE chat_id = ${chatId} AND state = 'waiting' ORDER BY created_at`

async function keep(userId: string, chatId: string, prompt: string): Promise<{ id: string; waiting: true }> {
  const said = fits(tidy(prompt))
  if (!said) fail('Say what to change.', 400)
  await sql.begin(async t => {
    const tx = t as unknown as Tx
    await tx`SELECT id FROM pro_edit_jobs WHERE id = ${chatId} AND user_id = ${userId} FOR UPDATE`
    const had = (await waitingOf(chatId, tx)).map(r => r.text as string)
    // (sent twice)
    if (had.at(-1) === said) return
    if (had.length >= MOST_WAITING) fail(`${MOST_WAITING} messages are waiting already. Remove one, or wait for this video.`, 409)
    together(joined([...had, said]), 'All that is waiting')
    await tx`INSERT INTO pro_edit_said (chat_id, user_id, text, state, waits_for) VALUES (${chatId}, ${userId}, ${said}, 'waiting', ${busy(await thread(userId, chatId, tx))?.id ?? null})`
  })
  // (the video was done in that moment)
  await sendWaiting(userId, chatId).catch(e => console.warn('[pro-edit] a waiting message is sent later:', e instanceof Error ? e.message : e))
  return { id: chatId, waiting: true }
}

/** What waits in this chat sent as its next change, if it is time. Safe to call at any time, from several copies of the site */
export async function sendWaiting(userId: string, chatId: string): Promise<void> {
  const rows = await thread(userId, chatId)
  if (busy(rows) || saving(rows)) return
  const msgs = await waitingOf(chatId), ids = msgs.map(m => m.id as string)
  if (!ids.length) return
  const hold = (why: string) => sql`UPDATE pro_edit_said SET state = 'held', why = ${why} WHERE id = ANY(${ids}::uuid[]) AND state = 'waiting'`
  const done = lastDone(rows)
  if (!done) return void await hold('Your video could not be made, so there is nothing to change yet. Your words are kept here.')
  if (msgs.some(m => rows.some(r => r.id === m.waits_for && r.status === 'failed'))) return void await hold('The video before this could not be made. Send it now, and I change your last finished video.')
  if (msgs.some(m => m.old)) return void await hold('This waited for more than a day. Send it now if you still want it.')
  const which = (done.result as { which?: { shots?: unknown[] } | null } | null)?.which?.shots
  if (rows.at(-1) === done && msgs.some(m => m.waits_for === done.id) && (askedIn(done.result) || which?.length)) return void await hold('I asked you something above. Answer it first, or send this now.')
  try {
    await sendChange(userId, chatId, joined(msgs.map(m => m.text as string)), undefined, async (tx, id) => {
      const sent = await tx`UPDATE pro_edit_said SET state = 'sent', edit_id = ${id} WHERE id = ANY(${ids}::uuid[]) AND state = 'waiting' RETURNING 1`
      // (one was taken back, or another copy of the site has them: nothing is made of this, and the next round looks again)
      if (sent.length !== ids.length) throw Object.assign(new Error('changed meanwhile'), { changed: true })
    })
  } catch (e) {
    if ((e as { changed?: boolean }).changed) return
    // (another copy of the site, or a message by hand, was first)
    const now = await thread(userId, chatId)
    if (busy(now) || saving(now)) return
    const { status, message } = e as { status?: number; message?: string }
    if (status && message) return void await hold(message)
    // (the database or storage for a moment: tried again, not for ever)
    const [m] = await sql`UPDATE pro_edit_said SET tries = tries + 1 WHERE id = ANY(${ids}::uuid[]) RETURNING tries`
    if (Number(m?.tries) >= 10) await hold('I could not send this. Try it again.')
    throw e
  }
}

/** A held message sent again */
export async function sendAgain(userId: string, chatId: string, id: string): Promise<{ id: string }> {
  await mayTouch(chatId, id)
  const now = busy(await thread(userId, chatId))
  await sql`UPDATE pro_edit_said SET state = 'waiting', why = NULL, tries = 0, waits_for = ${now?.id ?? null}, created_at = clock_timestamp() WHERE id = ${id} AND chat_id = ${chatId} AND user_id = ${userId} AND state = 'held'`
  await sendWaiting(userId, chatId)
  return { id: chatId }
}
/** Taken back, while it is not being made yet */
export async function takeBack(userId: string, chatId: string, id: string): Promise<{ id: string }> {
  await mayTouch(chatId, id)
  const gone = await sql`DELETE FROM pro_edit_said WHERE id = ${id} AND chat_id = ${chatId} AND user_id = ${userId} AND state IN ('waiting', 'held') RETURNING 1`
  if (!gone.length && (await sql`SELECT 1 FROM pro_edit_said WHERE id = ${id} AND user_id = ${userId} AND state = 'sent'`).length) fail('I have started on this already.', 409)
  return { id: chatId }
}
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
async function mayTouch(chatId: string, id: unknown) {
  if (!chatMoreOn() || !UUID.test(chatId) || typeof id !== 'string' || !UUID.test(id)) fail('Not found', 404)
  await ensureSaid()
}

export interface NextUp { id: string; text: string; held: boolean; why: string | null }
/** For the page: what they said about the plan after their first message, and what is still to be done */
export async function saidIn(chatId: string): Promise<{ first: string | null; plan: string[]; next: NextUp[]; round: number; replanning: boolean }> {
  await ensureSaid()
  const rows = await sql`SELECT id, text, state, why FROM pro_edit_said WHERE chat_id = ${chatId} AND state <> 'sent' ORDER BY created_at`
  const [j] = await sql`SELECT prompt FROM pro_edit_jobs WHERE id = ${chatId}`, plan = rows.filter(r => r.state === 'plan').map(r => r.text as string)
  const [b] = plan.length ? await sql`SELECT status, coalesce((start->>'round')::int, 0) AS round FROM pro_edit_briefs WHERE edit_id = ${chatId}`.catch(e => { if (e?.code === '42P01') return []; throw e }) : []
  return { first: (j?.prompt as string | null) ?? null, plan, round: Number(b?.round ?? 0), replanning: b?.status === 'reading',
    next: rows.filter(r => r.state !== 'plan').map(r => ({ id: r.id as string, text: r.text as string, held: r.state === 'held', why: (r.why as string | null) ?? null })) }
}

/** Every chat whose turn it may be. (Not of an account that is blocked or being deleted) */
export async function sweepSaid(): Promise<void> {
  await ensureSaid()
  const chats = await sql`SELECT s.chat_id, s.user_id FROM pro_edit_said s JOIN users u ON u.id = s.user_id
    WHERE s.state = 'waiting' AND to_jsonb(u)->>'deleted_at' IS NULL AND to_jsonb(u)->>'blocked_at' IS NULL
      AND NOT EXISTS (SELECT 1 FROM pro_edit_jobs j WHERE j.id = s.waits_for AND j.status IN ('queued', 'running'))
    GROUP BY s.chat_id, s.user_id ORDER BY min(s.created_at) LIMIT 200`
  for (const c of chats) await sendWaiting(c.user_id as string, c.chat_id as string).catch(e => console.warn(`[pro-edit] ${c.chat_id}: a waiting message is not sent yet:`, e instanceof Error ? e.message : e))
}
/** Once per copy of the site (instrumentation.ts) */
export function startSaidSweep(): void {
  if (!chatMoreOn()) return
  let on = false
  setInterval(() => {
    if (on) return
    on = true
    sweepSaid().catch(e => console.warn('[pro-edit] waiting messages not looked at:', e instanceof Error ? e.message : e)).finally(() => { on = false })
  }, 30_000).unref?.()
}
