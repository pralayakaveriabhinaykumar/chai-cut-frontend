import type { NextRequest } from 'next/server'
import { CONTRACT, PasswordSignIn } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { passwordUser, sessionFor } from '@/modules/appApi/signin'
import { clientIp } from '@/modules/auth/limits'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Email + password sign-in (the website's checks and lockout), answered with app tokens */
export async function POST(req: NextRequest) {
  try {
    const b = await body(req, PasswordSignIn)
    const userId = await passwordUser(b.email, b.password, clientIp(req.headers))
    return ok(CONTRACT['auth/password'].POST, await sessionFor(userId, b, 'email'))
  } catch (e) { return fail(e) }
}
