import type { NextRequest } from 'next/server'
import { CONTRACT, ProMessageBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { once } from '@/modules/appApi/once'
import { proEdit, sayToProEdit } from '@/modules/appApi/proEdit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ chatId: string }> }
const C = CONTRACT['pro-edit/[chatId]']

export async function GET(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireAppUser(req), { chatId } = await params
    return ok(C.GET, await proEdit(user.id, chatId))
  } catch (e) { return fail(e) }
}

/** Sent twice: one change */
export async function POST(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireAppUser(req), { chatId } = await params, b = await body(req, ProMessageBody)
    const { note } = await once(req, user.id, `pro-edit:${chatId}`, () => sayToProEdit(user.id, chatId, b))
    return ok(C.POST, { ...await proEdit(user.id, chatId), ...(note && { note }) })
  } catch (e) { return fail(e) }
}
