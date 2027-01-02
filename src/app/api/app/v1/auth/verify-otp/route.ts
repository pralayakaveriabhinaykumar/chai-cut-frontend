import type { NextRequest } from 'next/server'
import sql from '@/lib/db'
import { CONTRACT, VerifyOtpBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { checkLock, sessionFor } from '@/modules/appApi/signin'
import { verifyOtp } from '@/modules/auth/services'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** The sign-up email code: confirms the account and signs the app in */
export async function POST(req: NextRequest) {
  try {
    const b = await body(req, VerifyOtpBody)
    await verifyOtp(b.email, b.code, 'signup', b.password)
    const [u] = await sql`SELECT id FROM users WHERE email = ${b.email.toLowerCase().trim()}`
    if (!u) throw Object.assign(new Error('No account for this email'), { status: 404, code: 'not_found' })
    await checkLock(u.id as string)
    return ok(CONTRACT['auth/verify-otp'].POST, await sessionFor(u.id as string, b, 'email', true))
  } catch (e) { return fail(e) }
}
