import type { NextRequest } from 'next/server'
import { CONTRACT, ResetBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { resetPassword } from '@/modules/auth/services'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** A new password with the emailed code (then the app signs in with it) */
export async function POST(req: NextRequest) {
  try {
    const b = await body(req, ResetBody)
    await resetPassword(b.email, b.code, b.password)
    return ok(CONTRACT['auth/reset-password'].POST, { ok: true })
  } catch (e) { return fail(e) }
}
