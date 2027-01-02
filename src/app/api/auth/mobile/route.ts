import { NextRequest, NextResponse } from 'next/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// "Continue with Google" for the Shortcut Pro Edit app (.proedit-app, user 11 Dec 2026). Google's sign-in can't run
// inside an app's own screen, so the app opens it in the phone's browser:
//   1. GET /api/auth/mobile?start=google — Google's sign-in starts (the website's own, NextAuth)
//   2. Google sends the browser back here signed in — the session goes back to the app through its own link,
//      shortcutpro://auth?cookie=…, which only that app opens; the app then sends it with its requests.
// Nothing else is accepted: the app link is fixed here, never taken from the request.
// Off (not found) unless PRO_EDIT_APP_GOOGLE=on: any app on a phone may claim that link's name and would get the whole
// sign-in. Only for a test server; the Shortcut app signs in with Google by api/app/v1/auth/google, which has no such link.
const APP = 'shortcutpro://auth'

export async function GET(req: NextRequest) {
  if (process.env.PRO_EDIT_APP_GOOGLE !== 'on') return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const { auth, signIn, googleOn } = await import('@/auth')
  if (req.nextUrl.searchParams.get('start') === 'google') {
    if (!googleOn()) return NextResponse.redirect(`${APP}?error=google_off`)
    // (signIn throws Next's redirect to Google; Google returns to the second step below)
    await signIn('google', { redirectTo: '/api/auth/mobile' })
  }
  const session = await auth()
  if (!session?.user?.id || session.replaced) return NextResponse.redirect(`${APP}?error=signin`)
  // the session cookie as the browser holds it (a big one is split into .0, .1 …)
  const cookie = req.cookies.getAll()
    .filter(c => /^(__Secure-)?authjs\.session-token(\.\d+)?$/.test(c.name))
    .map(c => `${c.name}=${c.value}`)
    .join('; ')
  if (!cookie) return NextResponse.redirect(`${APP}?error=signin`)
  return NextResponse.redirect(`${APP}?cookie=${encodeURIComponent(cookie)}`)
}
