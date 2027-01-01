import type { NextRequest } from 'next/server'
import { CONTRACT, PasswordChangeBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { changePassword } from '@/server/services/account'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Change the password: the current one, then the new one (the website's rules) */
export async function POST(req: NextRequest) {
  try {
    const user = await requireAppUser(req)
    const b = await body(req, PasswordChangeBody)
    await changePassword(user.id, b.current, b.next, user.sid)
    return ok(CONTRACT['me/password'].POST, { ok: true })
  } catch (e) { return fail(e) }
}
