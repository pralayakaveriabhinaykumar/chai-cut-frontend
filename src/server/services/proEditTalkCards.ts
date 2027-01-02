/**
 * The lines and shots of a finished talking head edit as cards: the site's side (the worker's lib/talkCards.ts and jobs/talk_cards.ts save
 * them, and make the change). Only where the worker said it has them (result.talk_cards). A plan sent is a change by hand: one new version, no
 * message, and the edits made in the editor go with it, as with a message.
 */
import { GetObjectCommand } from '@aws-sdk/client-s3'
import { r2, R2_BUCKET } from '@/lib/r2'
import { planOf, readPlan, samePlan, saysPlan, type TalkLine, type TalkRow, type TalkShot } from '@/app/pro-edit/talkRow'
import { addVersion, fail, guardFor, handEditsOf, languageOf, sign, thread, type ManualEdits } from './proEditChat'

type Rows = Awaited<ReturnType<typeof thread>>
type SavedShot = Omit<TalkShot, 'url'> & { picture?: string | null }
type SavedLine = Omit<TalkLine, 'url' | 'shots'> & { picture?: string | null; shots: SavedShot[] }
interface Saved { kind: 'talk'; length_ms: number; lines: SavedLine[]; loose: SavedShot[] }

async function saved(rows: Rows, editId: string): Promise<Saved> {
  const edit = rows.find(r => r.id === editId), res = (edit?.result ?? {}) as { talk_cards?: unknown; state_of?: string }
  if (!edit || edit.status !== 'done') fail('Not found', 404)
  if (res.talk_cards !== true) fail('This video has no cards for its lines. Ask for the change in the chat.', 409)
  // (a version that changed nothing stands on the one before it)
  const obj = await r2.send(new GetObjectCommand({ Bucket: R2_BUCKET, Key: `pro_edits/${res.state_of ?? editId}/talk_cards.json` })).catch(() => null), text = await obj?.Body?.transformToString().catch(() => null)
  if (!text) fail('The lines of this video could not be loaded.', 409)
  return JSON.parse(text!) as Saved
}
export async function getTalkCards(userId: string, chatId: string, editId: string): Promise<TalkRow> {
  await guardFor(userId)
  const s = await saved(await thread(userId, chatId), editId), shots = (v: SavedShot[]) => Promise.all(v.map(async ({ picture, ...x }) => ({ ...x, url: await sign(picture) })))
  return { edit_id: editId, kind: 'talk', length_ms: s.length_ms, lines: await Promise.all(s.lines.map(async ({ picture, ...l }) => ({ ...l, url: await sign(picture), shots: await shots(l.shots) }))), loose: await shots(s.loose) }
}

/** The newest finished version, when it is the one this is about and nothing is being made */
function newest(rows: Rows, editId: string, busy: string) {
  if (!rows.some(r => r.id === editId)) fail('Not found', 404)
  if (rows.some(r => r.status === 'queued' || r.status === 'running')) fail(busy, 409)
  const last = [...rows].reverse().find(r => r.status === 'done')
  if (!last || last.id !== editId) fail('The video has changed since. Load the page again to see the newest one.', 409)
  if ((last!.result as { changeable?: boolean } | null)?.changeable === false) fail('This video cannot be changed. Start a new chat with the same videos.', 409)
  return { last: last!, ids: (Array.isArray(last!.video_ids) && last!.video_ids.length ? last!.video_ids : [last!.video_id]) as string[] }
}
const BUSY = 'Wait for this edit to finish, then change its lines.'

export async function sendTalkCards(userId: string, chatId: string, editId: string, planIn: unknown): Promise<{ id: string; kept: boolean; notKept: string[]; older: boolean }> {
  await guardFor(userId)
  const rows = await thread(userId, chatId), { last, ids } = newest(rows, editId, BUSY), s = await saved(rows, editId), row = s as unknown as TalkRow, plan = readPlan(planIn, row)
  if (typeof plan === 'string') return fail(plan, 400)
  if (samePlan(plan, planOf(row))) fail('Nothing was changed.', 400)
  const hand = await handEditsOf(userId, last as unknown as { id: string; result: unknown })
    .catch(e => { console.warn('[pro-edit] hand edits not read:', e instanceof Error ? e.message : e); return { manual: {} as ManualEdits, notKept: [] as string[], older: false } }), kept = Object.keys(hand.manual).length > 0
  // (no `style`: a message is what a model reads, and here there is none to read)
  const id = await addVersion(userId, chatId, BUSY, { ids, prompt: `Edited by hand: ${saysPlan(row, plan)}`, parent: editId }, { language: await languageOf(ids[0]), talk_cards: plan, ...(kept ? { manual: hand.manual } : {}) })
  return { id, kept, notKept: hand.notKept, older: hand.older }
}

/** Which of two changes to the same part stays: an answer for every part that was asked about, or cancel */
export async function answerClash(userId: string, chatId: string, editId: string, answer: unknown): Promise<{ id: string }> {
  await guardFor(userId)
  const rows = await thread(userId, chatId), { last, ids } = newest(rows, editId, BUSY), items = askedIn(last.result), a = (answer && typeof answer === 'object' ? answer : {}) as { cancel?: unknown; choices?: unknown }
  if (!items) return fail('There is no question to answer any more. Load the page again.', 409)
  const given = (a.choices && typeof a.choices === 'object' ? a.choices : {}) as Record<string, unknown>, choices = Object.fromEntries(items.flatMap(i => Object.hasOwn(given, i.part) && (given[i.part] === 'keep' || given[i.part] === 'override') ? [[i.part, given[i.part] as string]] : []))
  if (a.cancel !== true && Object.keys(choices).length !== items.length) fail('Choose one answer for each.', 400)
  const says = a.cancel === true ? 'Cancel, change nothing' : items.map(i => `${i.name}: ${choices[i.part] === 'keep' ? 'keep it as it is' : 'override with my new change'}`).join(', ').replace(/^./, c => c.toUpperCase())
  return { id: await addVersion(userId, chatId, BUSY, { ids, prompt: says, parent: editId }, { language: await languageOf(ids[0]), clash: a.cancel === true ? { cancel: true } : { choices } }) }
}
/** The open question of a version (worker: result.talk.ask), only what the page needs of it */
export function askedIn(result: unknown): { part: string; name: string }[] | null {
  const items = (result as { talk?: { ask?: { items?: unknown } | null } | null } | null)?.talk?.ask?.items
  return Array.isArray(items) && items.length ? items.map(i => ({ part: String(i?.part ?? ''), name: String(i?.name ?? '') })) : null
}
