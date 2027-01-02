import { randomUUID } from 'node:crypto'
import { checkMusicFile, MAX_MUSIC_BYTES } from './music'
import { brandFontKey } from '@/lib/shared/brandKit'

/**
 * Direct small uploads (spec 015 T073). Switch DIRECT_UPLOADS (server) / NEXT_PUBLIC_DIRECT_UPLOADS
 * (browser), 'on' to use; unset, the browser posts the file to the old routes as today
 * (/api/overlays/upload, /api/audio/upload, /api/brand-kits/logo, /api/brand-kits/font, all kept).
 *
 * With it on, a photo, song, logo or font goes from the browser straight to R2:
 *   1. POST /api/uploads/direct { kind, name, type, size }: size and type checked BEFORE anything is
 *      signed (a 100 MB photo is refused at once); a key in the person's own folder; a 10-minute PUT
 *      link with the type and the exact size bound into its signature.
 *   2. the browser PUTs the file to that link (the website never holds the bytes);
 *   3. POST /api/uploads/direct/done { kind, key, name? }: the stored file is checked again (its
 *      owner's folder, its real size; a font's first bytes), anything wrong is removed, and the
 *      answer is the old route's own answer, so the editor goes on as before.
 */

export type DirectKind = 'overlay' | 'music' | 'logo' | 'font'
const MB = 1024 * 1024
export const DIRECT_LIMITS: Record<DirectKind, number> = { overlay: 25 * MB, music: MAX_MUSIC_BYTES, logo: 5 * MB, font: 10 * MB }
const SIGN_SECONDS = 10 * 60
const PREVIEW_SECONDS = 60 * 60            // as uploadOverlay
const MUSIC_SECONDS = 6 * 60 * 60          // as musicUrl
const LOGO_SECONDS = 7 * 24 * 60 * 60      // as brandKits LOGO_LINK_SECONDS

/** The storage calls used (R2 in the app: directUploadsR2.ts; a fake in tests) */
export type UploadStore = {
  signPut: (key: string, type: string, size: number, expiresIn: number) => Promise<string>
  signGet: (key: string, expiresIn: number) => Promise<string>
  head: (key: string) => Promise<{ size: number; type: string } | null>
  read: (key: string, maxBytes: number) => Promise<Buffer>
  remove: (key: string) => Promise<void>
}
type Colours = (body: Buffer) => Promise<{ main: string; accent: string | null; palette: string[] } | null>

const fail = (message: string, status: number): never => { throw Object.assign(new Error(message), { status }) }
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
/** As media.ts safeName (the name stays in the key: the editor's Media library shows it) */
const safeName = (name: string) => name.normalize('NFKD').replace(/[^\w.\- ]+/g, '').trim().replace(/\s+/g, '-').replace(/\.{2,}/g, '.').slice(0, 80).replace(/\.+$/, '')
const baseOf = (name: string) => safeName(name.replace(/\.[^.]+$/, ''))
const extOf = (name: string) => (name.includes('.') ? name.split('.').pop()! : '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8)

const PHOTO_BY_EXT: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic', heif: 'image/heif', avif: 'image/avif' }
const LOGO_TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }
const isKind = (k: unknown): k is DirectKind => k === 'overlay' || k === 'music' || k === 'logo' || k === 'font'

const tooBig = (kind: DirectKind) => ({
  overlay: 'Photos can be up to 25 MB. Pick a smaller picture.',
  music: 'Music files can be up to 20 MB. Pick a smaller file or a shorter song.',
  logo: 'The logo can be at most 5 MB',
  font: 'A font file can be at most 10 MB',
}[kind])

export async function planDirectUpload(store: UploadStore, userId: string, f: { kind: DirectKind; name: string; type: string; size: number }): Promise<{ key: string; url: string; headers: Record<string, string> }> {
  if (!isKind(f.kind)) fail('Unknown upload', 400)
  const name = typeof f.name === 'string' ? f.name.slice(0, 200) : ''
  const type = typeof f.type === 'string' ? f.type.slice(0, 100) : ''
  const size = Number(f.size)
  if (!Number.isFinite(size) || !(size > 0)) fail('That file is empty.', 400)
  let key: string, contentType: string
  switch (f.kind) {
    case 'overlay': {
      // (any picture the old route took, but never SVG: it can carry script)
      const nameExt = extOf(name)
      contentType = /^image\/[\w.+-]+$/.test(type) ? type : (PHOTO_BY_EXT[nameExt] ?? '')
      if (!contentType || /svg/i.test(contentType) || nameExt === 'svg') fail('Pick a JPG, PNG, WebP or GIF picture.', 415)
      if (size > DIRECT_LIMITS.overlay) fail(tooBig('overlay'), 413)
      const base = baseOf(name)
      key = `overlays/${userId}/${randomUUID()}${base ? `--${base}` : ''}.${nameExt || contentType.slice(6).replace(/[^a-z0-9]/g, '').slice(0, 8) || 'img'}`
      break
    }
    case 'music': {
      checkMusicFile(name, type, size)
      const base = baseOf(name)
      key = `audio/${userId}/${randomUUID()}${base ? `--${base}` : ''}.${extOf(name) || 'audio'}`
      contentType = type || 'application/octet-stream'
      break
    }
    case 'logo': {
      const ext = LOGO_TYPES[type]
      if (!ext) fail('Use a PNG, JPG or WebP picture for the logo', 415)
      if (size > DIRECT_LIMITS.logo) fail(tooBig('logo'), 413)
      key = `brand/${userId}/${randomUUID()}.${ext}`
      contentType = type
      break
    }
    default: {
      const ext = extOf(name)
      if (ext !== 'ttf' && ext !== 'otf') fail('Use a TTF or OTF font file', 415)
      if (size > DIRECT_LIMITS.font) fail(tooBig('font'), 413)
      key = brandFontKey(userId, `BrandFont-${randomUUID()}`)
      contentType = ext === 'otf' ? 'font/otf' : 'font/ttf'
    }
  }
  const url = await store.signPut(key, contentType, size, SIGN_SECONDS)
  return { key, url, headers: { 'Content-Type': contentType } }
}

/** The key patterns each kind may finish (made by planDirectUpload for this person) */
function keyFits(kind: DirectKind, userId: string, key: string): boolean {
  if (typeof key !== 'string' || key.length > 400 || key.includes('..') || key.includes('//')) return false
  const u = userId.replace(/[^0-9a-f-]/gi, '')
  if (u !== userId) return false
  const re = {
    overlay: new RegExp(`^overlays/${u}/${UUID}(--[\\w.\\-]+)?\\.[a-z0-9]{1,8}$`),
    music: new RegExp(`^audio/${u}/${UUID}(--[\\w.\\-]+)?\\.[a-z0-9]{1,8}$`),
    logo: new RegExp(`^brand/${u}/${UUID}\\.(png|jpg|webp)$`),
    font: new RegExp(`^brand/${u}/fonts/${UUID}$`),
  }[kind]
  return re.test(key)
}

export async function finishDirectUpload(store: UploadStore, userId: string, f: { kind: DirectKind; key: string; name?: string }, deps: { colours: Colours }): Promise<Record<string, unknown>> {
  if (!isKind(f.kind) || !keyFits(f.kind, userId, f.key)) fail('Upload not found', 404)
  const kind = f.kind, key = f.key
  const head = await store.head(key)
  if (!head) fail('Upload not found', 404)
  if (head!.size > DIRECT_LIMITS[kind] || !(head!.size > 0)) {
    await store.remove(key).catch(() => {})
    fail(head!.size > 0 ? tooBig(kind) : 'That file is empty.', head!.size > 0 ? 413 : 400)
  }
  switch (kind) {
    case 'overlay':
      return { storage_path: key, preview_url: await store.signGet(key, PREVIEW_SECONDS) }
    case 'music':
      return { storage_path: key, url: await store.signGet(key, MUSIC_SECONDS) }
    case 'logo': {
      const body = await store.read(key, DIRECT_LIMITS.logo)
      const [url, colors] = await Promise.all([store.signGet(key, LOGO_SECONDS).catch(() => null), deps.colours(body).catch(() => null)])
      return { path: key, url, colors }
    }
    default: {
      const first = (await store.read(key, DIRECT_LIMITS.font)).subarray(0, 4).toString('latin1')
      if (!(first === 'OTTO' || first === '\x00\x01\x00\x00' || first === 'true')) {
        await store.remove(key).catch(() => {})
        fail('Use a TTF or OTF font file', 400)
      }
      const id = key.split('/').pop()!
      const name = String(f.name ?? '').replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim().slice(0, 40) || 'Brand font'
      return { family: `BrandFont-${id}`, name }
    }
  }
}

/** POST /api/uploads/direct and /api/uploads/direct/done; DIRECT_UPLOADS unset → 404, nothing touched */
export function makeDirectUploadHandlers(deps: { enabled: () => boolean; userId: () => Promise<string | null>; store: () => UploadStore; colours: Colours }) {
  const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
  const run = (fn: (userId: string, body: Record<string, unknown>) => Promise<unknown>) => async (req: Request) => {
    if (!deps.enabled()) return json({ error: 'Not found' }, 404)
    const userId = await deps.userId()
    if (!userId) return json({ error: 'Unauthorized' }, 401)
    const body = await req.json().catch(() => null) as Record<string, unknown> | null
    if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ error: 'Bad request' }, 400)
    try {
      return json(await fn(userId, body))
    } catch (e) {
      const status = (e as { status?: number }).status
      if (status && status < 500) return json({ error: (e as Error).message }, status)
      console.error('[direct-uploads]', e)
      return json({ error: 'Upload failed' }, 500)
    }
  }
  return {
    sign: run((userId, b) => planDirectUpload(deps.store(), userId, { kind: b.kind as DirectKind, name: String(b.name ?? ''), type: String(b.type ?? ''), size: Number(b.size) })),
    done: run((userId, b) => finishDirectUpload(deps.store(), userId, { kind: b.kind as DirectKind, key: String(b.key ?? ''), name: typeof b.name === 'string' ? b.name : undefined }, { colours: deps.colours })),
  }
}
