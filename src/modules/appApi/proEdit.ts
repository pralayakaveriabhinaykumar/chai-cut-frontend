import type { z } from 'zod'
import { answerBrief, getChat, listChats, startChat } from '@/server/services/proEditChat'
import { sendAgain, sendMessage, takeBack, waitsFirst } from '@/server/services/proEditMore'
import { proEditOn } from '@/server/services/proEdit'
import type { ProAnswerBody, ProMessageBody, ProStartBody } from './contract'
import { ID, notFound } from './edit'

// The phone's Pro edit: the website's own services (each answers 404 for somebody else's chat: proEdit.test.ts)
const on = () => { if (!proEditOn()) throw Object.assign(new Error('Pro edit is not switched on yet.'), { status: 404, code: 'off' }) }
const known = (chatId: string) => { on(); if (!ID.test(chatId)) throw notFound() }

export async function proEdits(userId: string) { on(); return listChats(userId) }
export async function startProEdit(userId: string, b: z.infer<typeof ProStartBody>): Promise<{ id?: string; waits?: string }> {
  on()
  const waits = waitsFirst(b.prompt)
  return waits ? { waits } : startChat(userId, b.takes, b.prompt, undefined, undefined, undefined, b.shape)
}
export async function proEdit(userId: string, chatId: string) { known(chatId); return getChat(userId, chatId) }
export async function sayToProEdit(userId: string, chatId: string, b: z.infer<typeof ProMessageBody>) { known(chatId); await sendMessage(userId, chatId, b.prompt, undefined, b.answers) }
export async function answerProEdit(userId: string, chatId: string, b: z.infer<typeof ProAnswerBody>) { known(chatId); await answerBrief(userId, chatId, b) }
export async function proEditNext(userId: string, chatId: string, id: string, back: boolean) { known(chatId); await (back ? takeBack : sendAgain)(userId, chatId, id) }
