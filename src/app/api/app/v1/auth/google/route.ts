import type { NextRequest } from 'next/server'
import { CONTRACT, GoogleBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { checkLock, sessionFor } from '@/modules/appApi/signin'
import { GoogleTokenError, userForGoogle, verifyGoogleIdToken } from '@/modules/auth/google'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Continue with Google: Google's ID token from the phone's own Google sign-in */
export async function POST(req: NextRequest) {
  try {
    const b = await body(req, GoogleBody)
    let who
    try { who = await verifyGoogleIdToken(b.idToken) }
    catch (e) {
      console.warn('[app-api] Google sign-in refused:', (e as Error).message)
      const msg = e instanceof GoogleTokenError && /confirmed email/.test(e.message)
        ? 'Google didn’t share a confirmed email for that account. Try another Google account.'
        : 'Google sign-in didn’t finish. Try again.'
      throw Object.assign(new Error(msg), { status: 401, code: 'google_refused' })
    }
    const user = await userForGoogle(who)
    await checkLock(user.id)
    return ok(CONTRACT['auth/google'].POST, await sessionFor(user.id, b, 'google', user.created))
  } catch (e) { return fail(e) }
}
