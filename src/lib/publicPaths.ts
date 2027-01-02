// Pages anyone can open without signing in. Legal pages must be here: app store reviewers check them.
// Used by the server check (auth.config.ts) and the browser check (app/providers.tsx). Razorpay's
// website review checks prices and the refund policy signed out too: payments from a site it has not
// approved are blocked.
// (/launch: the launch countdown, lib/launchGate.ts; /credits: the open-source models and their licences)
export const PUBLIC_PATHS = ['/', '/pricing', '/refunds', '/privacy', '/terms', '/support', '/delete-account', '/launch', '/credits']

// The sign-in pages (a signed-in visitor is sent on to the dashboard from these)
export const AUTH_PAGES = ['/login', '/signup', '/verify-otp', '/forgot-password', '/reset-password', '/restore-account']

// The parts of the site that need an account: a signed-out visitor is sent to sign in from these
// only. Any other address that isn't a page (/abc, an old link) shows "Page not found", not the
// sign-in page (F2 bug 9). A new signed-in page needs its first folder here: publicPaths.test.ts
// fails until every page folder in src/app is in one of these lists.
export const SIGNED_IN_AREAS = ['/dashboard', '/upload', '/videos', '/editor', '/brand', '/billing', '/settings', '/guide', '/pro-edit']

// Pages that are only there on a dev server (not found anywhere else, so nobody is sent to sign in for them): the page asks for itself
export const DEV_PAGES = ['/ready-templates']

const under = (pathname: string, area: string) => pathname === area || pathname.startsWith(`${area}/`)

export const isAuthPage = (pathname: string) => AUTH_PAGES.some(p => under(pathname, p))

/** Whether a signed-out visitor at this address should be sent to sign in */
export const needsSignIn = (pathname: string) => SIGNED_IN_AREAS.some(a => under(pathname, a))

/** A page anyone may open (the home page only as itself, the others with what is under them) */
export const isPublicPage = (pathname: string) => PUBLIC_PATHS.some(p => (p === '/' ? pathname === '/' : under(pathname, p)))

/**
 * Where a browser goes once its sign-in was replaced (api/auth/signed-out): back to the public page it was on
 * (user, 2026-12-22: the app's Privacy Policy link opened in a browser holding an old QA sign-in landed on Login
 * instead of the policy), else Login. Only a path on this site, never another address.
 */
export function afterSignedOut(to: string | null | undefined): string {
  if (!to || !to.startsWith('/') || to.startsWith('//') || to.includes('\\')) return '/login'
  const path = to.split(/[?#]/)[0]
  return isPublicPage(path) ? path : '/login'
}
