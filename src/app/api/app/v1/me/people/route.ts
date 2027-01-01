import type { NextRequest } from 'next/server'
import { CONTRACT } from '@/modules/appApi/contract'
import { fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { forgetReply, remembersPeople } from '@/server/services/people'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Whether people in this account's videos are remembered from one to the next */
export async function GET(req: NextRequest) {
  try {
    const user = await requireAppUser(req)
    return ok(CONTRACT['me/people'].GET, { on: await remembersPeople(user.id) })
  } catch (e) { return fail(e) }
}

/** "Forget the people in my videos"; pressed twice is as once */
export async function DELETE(req: NextRequest) {
  try {
    const user = await requireAppUser(req)
    const { status, body } = await forgetReply(user.id)
    if ('error' in body) throw Object.assign(new Error(body.error), { status, expose: true, code: 'not_cleared' })
    return ok(CONTRACT['me/people'].DELETE, { ok: true })
  } catch (e) { return fail(e) }
}
