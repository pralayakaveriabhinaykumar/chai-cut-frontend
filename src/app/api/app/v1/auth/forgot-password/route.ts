import type { NextRequest } from 'next/server'
import { CONTRACT, ForgotBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requestPasswordReset } from '@/modules/auth/services'
import { clientIp } from '@/modules/auth/limits'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Email a password-reset code (never says whether the email has an account) */
export async function POST(req: NextRequest) {
  try {
    const b = await body(req, ForgotBody)
    await requestPasswordReset(b.email, clientIp(req.headers))
    return ok(CONTRACT['auth/forgot-password'].POST, { ok: true })
  } catch (e) { return fail(e) }
}
