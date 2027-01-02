import type { NextRequest } from 'next/server'
import { CONTRACT, ProAnswerBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { answerProEdit, proEdit } from '@/modules/appApi/proEdit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ chatId: string }> }

/** Pressed twice: the service starts an edit once for each plan */
export async function POST(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireAppUser(req), { chatId } = await params
    await answerProEdit(user.id, chatId, await body(req, ProAnswerBody))
    return ok(CONTRACT['pro-edit/[chatId]/brief'].POST, await proEdit(user.id, chatId))
  } catch (e) { return fail(e) }
}
