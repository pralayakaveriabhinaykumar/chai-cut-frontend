import type { z } from 'zod'
import sql from '@/lib/db'
import { handEditsNote } from '@/modules/editor/proSimple'
import { planMoreOn } from '@/server/services/planMore'
import { answerBrief, getChat, listChats, startChat } from '@/server/services/proEditChat'
import { sendAgain, sendMessage, takeBack, waitsFirst } from '@/server/services/proEditMore'
import { proEditOn } from '@/server/services/proEdit'
import type { ProAnswerBody, ProMessageBody, ProStartBody } from './contract'
import { ID, notFound } from './edit'

// The phone's Pro edit: the website's own services (each answers 404 for somebody else's chat: proEdit.test.ts)
const on = () => { if (!proEditOn()) throw Object.assign(new Error('Pro edit is not switched on yet.'), { status: 404, code: 'off' }) }
const known = (chatId: string) => { on(); if (!ID.test(chatId)) throw notFound() }

/** With PLAN_MORE off the services keep the first 800 letters and say nothing (the website's box stops there): said here */
const whole = (said: string) => { if (!planMoreOn() && said.length > 800) throw Object.assign(new Error(`A message can have up to 800 letters. Yours has ${said.length}.`), { status: 400, code: 'bad_request' }) }

/** The list, each edit with where its newest version is ('asking': its plan waits for them). The website's list shows no state, and its `status` is the first version's own row */
export async function proEdits(userId: string) {
  on()
  const list = await listChats(userId)
  const now = new Map((await sql<{ root: string; id: string; status: string }[]>`
    WITH RECURSIVE thread AS (
      SELECT id AS root, id, status, created_at FROM pro_edit_jobs WHERE user_id = ${userId} AND parent_id IS NULL AND id = ANY(${list.chats.map(c => c.id)})
      UNION ALL SELECT t.root, p.id, p.status, p.created_at FROM pro_edit_jobs p JOIN thread t ON p.parent_id = t.id
    ) SELECT DISTINCT ON (root) root, id, status FROM thread ORDER BY root, created_at DESC`).map(r => [r.root, r]))
  const first = [...now.values()].filter(r => r.id === r.root).map(r => r.id)
  const asking = new Set((await sql<{ edit_id: string }[]>`SELECT edit_id FROM pro_edit_briefs WHERE edit_id = ANY(${first}) AND status NOT IN ('reading', 'answered')`
    .catch(e => { if (e?.code === '42P01') return []; throw e })).map(r => r.edit_id))
  return { ...list, chats: list.chats.map(c => ({ ...c, status: asking.has(c.id) ? 'asking' : now.get(c.id)?.status ?? c.status })) }
}
export async function startProEdit(userId: string, b: z.infer<typeof ProStartBody>): Promise<{ id?: string; waits?: string }> {
  on(); whole(b.prompt)
  const waits = waitsFirst(b.prompt)
  return waits ? { waits } : startChat(userId, b.takes, b.prompt, undefined, undefined, undefined, b.shape)
}
export async function proEdit(userId: string, chatId: string) { known(chatId); return getChat(userId, chatId) }
/** `note`: what of their own edits from the editor goes with the change, and what can't */
export async function sayToProEdit(userId: string, chatId: string, b: z.infer<typeof ProMessageBody>) {
  known(chatId); whole(b.prompt)
  return { note: handEditsNote(await sendMessage(userId, chatId, b.prompt, undefined, b.answers)) }
}
export async function answerProEdit(userId: string, chatId: string, b: z.infer<typeof ProAnswerBody>) { known(chatId); await answerBrief(userId, chatId, b) }
export async function proEditNext(userId: string, chatId: string, id: string, back: boolean) { known(chatId); await (back ? takeBack : sendAgain)(userId, chatId, id) }
