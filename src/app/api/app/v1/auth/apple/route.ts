import type { NextRequest } from 'next/server'
import { AppleBody, CONTRACT } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { checkLock, sessionFor } from '@/modules/appApi/signin'
import { nameFrom, userForApple, verifyAppleToken } from '@/modules/auth/apple'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Sign in with Apple: Apple's identity token from the phone's own sheet, with this sign-in's nonce */
export async function POST(req: NextRequest) {
  try {
    const b = await body(req, AppleBody)
    let who
    try { who = await verifyAppleToken(b.identityToken, b.nonce) }
    catch (e) {
      console.warn('[app-api] Sign in with Apple refused:', (e as Error).message)
      throw Object.assign(new Error('Sign in with Apple didn’t finish. Try again.'), { status: 401, code: 'apple_refused' })
    }
    const user = await userForApple(who, nameFrom(b.givenName, b.familyName))
    if (!user) throw Object.assign(new Error('Apple didn’t share an email for this Apple Account. Try again and share your email.'), { status: 400, code: 'apple_no_email' })
    await checkLock(user.id)
    return ok(CONTRACT['auth/apple'].POST, await sessionFor(user.id, b, 'apple', user.created))
  } catch (e) { return fail(e) }
}
