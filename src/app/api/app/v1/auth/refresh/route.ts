import type { NextRequest } from 'next/server'
import { CONTRACT, RefreshBody } from '@/modules/appApi/contract'
import { body, error, fail, ok } from '@/modules/appApi/respond'
import { RefreshError, refreshSession } from '@/modules/appApi/tokens'
import { checkLock } from '@/modules/appApi/signin'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** New tokens for the refresh token (which changes every time). Any 401 here: the app goes to sign-in. */
export async function POST(req: NextRequest) {
  try {
    const b = await body(req, RefreshBody)
    const r = await refreshSession(b.refreshToken, b.attempt)
    await checkLock(r.userId)
    return ok(CONTRACT['auth/refresh'].POST, { accessToken: r.accessToken, accessExpiresAt: r.accessExpiresAt, refreshToken: r.refreshToken })
  } catch (e) {
    if (e instanceof RefreshError) return error(401, 'Please sign in again', e.code, e.reason ? { reason: e.reason } : undefined)
    return fail(e)
  }
}
