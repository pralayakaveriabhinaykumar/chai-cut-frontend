import type { NextRequest } from 'next/server'
import { CONTRACT, ResendBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { resendOtp } from '@/modules/auth/services'
import { clientIp } from '@/modules/auth/limits'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** "Send the code again" (only to an email waiting for one; the same answer either way, as the website) */
export async function POST(req: NextRequest) {
  try {
    const b = await body(req, ResendBody)
    await resendOtp(b.email, b.purpose, clientIp(req.headers))
    return ok(CONTRACT['auth/resend-code'].POST, { ok: true })
  } catch (e) { return fail(e) }
}
