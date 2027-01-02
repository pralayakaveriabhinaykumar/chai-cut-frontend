import type { NextRequest } from 'next/server'
import { CONTRACT, ProNextBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { proEdit, proEditNext } from '@/modules/appApi/proEdit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ chatId: string }> }
const does = (back: boolean) => async (req: NextRequest, { params }: Ctx) => {
  try {
    const user = await requireAppUser(req), { chatId } = await params
    await proEditNext(user.id, chatId, (await body(req, ProNextBody)).id, back)
    return ok(CONTRACT['pro-edit/[chatId]/next'].POST, await proEdit(user.id, chatId))
  } catch (e) { return fail(e) }
}
export const POST = does(false)
export const DELETE = does(true)
