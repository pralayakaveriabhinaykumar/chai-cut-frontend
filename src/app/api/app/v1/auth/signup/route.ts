import type { NextRequest } from 'next/server'
import { CONTRACT, SignupBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { signupUser } from '@/modules/auth/services'
import { clientIp } from '@/modules/auth/limits'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Create an account: the same as the website's (password rules, blocked emails, the code limits); a code is emailed */
export async function POST(req: NextRequest) {
  try {
    const b = await body(req, SignupBody)
    await signupUser(b.email, b.password, clientIp(req.headers))
    return ok(CONTRACT['auth/signup'].POST, { ok: true, next: 'verify_code' })
  } catch (e) { return fail(e) }
}
