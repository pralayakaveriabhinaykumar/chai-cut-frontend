import { NextRequest, NextResponse } from 'next/server'
import { accountStatus } from '@/modules/auth/services'
import { accountLock } from '@/server/services/accountDeletion'
import { clientIp } from '@/modules/auth/limits'
import { looksLikeEmail } from '@/lib/shared/email'
import { limits } from '@/server/limits'

// A few looks a minute per visitor is plenty for a person at the form, and slows anyone trying a
// list of emails
const LOOKS = { max: 20, windowMs: 60_000 }

/** The sign-in form's first step: is there an account for this email, and how does it sign in */
export async function POST(req: NextRequest) {
  // (Railway's own address header first: a visitor can write any x-forwarded-for)
  if (!await limits.allow('looks', clientIp(req.headers), LOOKS)) {
    return NextResponse.json({ error: 'Too many tries. Wait a minute and try again.' }, { status: 429 })
  }
  try {
    const { email } = await req.json()
    if (typeof email !== 'string' || !looksLikeEmail(email.trim())) {
      return NextResponse.json({ error: 'Enter a valid email' }, { status: 400 })
    }
    const status = await accountStatus(email)
    // (a deleted account: until when it can be restored, for the form's note)
    const restoreBy = status === 'deleted' ? ((await accountLock({ email })) as { restoreBy?: Date | null }).restoreBy ?? null : undefined
    return NextResponse.json({ status, ...(restoreBy !== undefined ? { restoreBy } : {}) })
  } catch {
    return NextResponse.json({ error: 'Could not check that email. Try again.' }, { status: 500 })
  }
}
