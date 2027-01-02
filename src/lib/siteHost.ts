/**
 * The site's own address is AUTH_URL's; www. in front of it (or without, when that has it) opens the same site. A Google
 * sign-in started on the other one comes back to the site's own, where the cookie that began it is not: it failed the
 * first time. So a signed-out visitor there is sent to the same page on the site's own address, before they can start one.
 * Null: nothing to do (not a page being opened, another host such as Railway's or a laptop's, or AUTH_URL not set).
 */
export function ownAddress(req: { method: string; headers: Headers }, url: { pathname: string; search: string }, site = process.env.AUTH_URL ?? process.env.NEXTAUTH_URL): string | null {
  if ((req.method !== 'GET' && req.method !== 'HEAD') || url.pathname === '/api' || url.pathname.startsWith('/api/')) return null
  let own: URL
  try { own = new URL(site ?? '') } catch { return null }
  const host = (req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? '').split(',')[0].trim().toLowerCase()
  const bare = (h: string) => h.replace(/^www\./, '')
  return host && host !== own.host && bare(host) === bare(own.host) ? `${own.origin}${url.pathname}${url.search}` : null
}
