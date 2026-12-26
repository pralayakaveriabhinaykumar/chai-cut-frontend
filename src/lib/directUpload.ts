/**
 * Direct small uploads, the browser side (spec 015 T073). `uploadFetch` takes the place of
 * `fetch(oldRoute, { method: 'POST', body: form })` for photos, songs, logos and fonts:
 * - NEXT_PUBLIC_DIRECT_UPLOADS unset: it IS that fetch (the old route, as today);
 * - on: the file goes straight to storage (sign → PUT → done, server/services/directUploads.ts) and
 *   the answer has the old route's shape. A file refused before signing (too big, wrong type)
 *   answers at once with that error. Anything else going wrong (the server's switch off, storage
 *   refusing the PUT, the network) falls back to the old route, so an upload never fails because of it.
 */
const KINDS: Record<string, 'overlay' | 'music' | 'logo' | 'font'> = {
  '/api/overlays/upload': 'overlay',
  '/api/audio/upload': 'music',
  '/api/brand-kits/logo': 'logo',
  '/api/brand-kits/font': 'font',
}
/** Answers that mean "this file is refused" (not "this way doesn't work"): shown as they are */
const REFUSED = new Set([400, 413, 415])

type Opts = { flag?: string; fetch?: typeof fetch }

export async function uploadFetch(url: string, init: RequestInit & { body: FormData }, opts: Opts = {}): Promise<Response> {
  const flag = 'flag' in opts ? opts.flag : process.env.NEXT_PUBLIC_DIRECT_UPLOADS
  const f = opts.fetch ?? ((u: RequestInfo | URL, i?: RequestInit) => fetch(u, i))
  const old = () => f(url, init)
  const kind = KINDS[url]
  const file = init.body instanceof FormData ? init.body.get('file') : null
  if (flag !== 'on' || !kind || !(file instanceof Blob)) return old()
  const name = file instanceof File ? file.name : 'file'
  try {
    const signed = await f('/api/uploads/direct', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, name, type: file.type, size: file.size }),
    })
    if (REFUSED.has(signed.status)) return signed
    if (!signed.ok) return old()
    const { key, url: putUrl, headers } = await signed.json() as { key: string; url: string; headers: Record<string, string> }
    const put = await f(putUrl, { method: 'PUT', headers, body: file })
    if (!put.ok) return old()
    const done = await f('/api/uploads/direct/done', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, key, name }),
    })
    if (done.ok || REFUSED.has(done.status)) return done
    return old()
  } catch {
    return old()
  }
}
