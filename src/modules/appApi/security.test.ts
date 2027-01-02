import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { NextRequest } from 'next/server'
import { AppError } from './contract'

// Every address of the phone app's API, found on disk: a new one is tested here without being added (plan task 2.14).
// Needs a LOCAL Postgres: DATABASE_URL=postgresql://postgres@127.0.0.1:5439/x DB_SSL=off AUTH_SECRET=…
const LOCAL = /@(127\.0\.0\.1|localhost)[:/]/.test(process.env.DATABASE_URL ?? '') && !!process.env.AUTH_SECRET
const db = { skip: LOCAL ? false : 'needs a local database' }

/** The only addresses that answer without a sign-in. Adding one here is a decision, not a fix for a failing test */
const OPEN = new Set(['health', 'config', 'auth/password', 'auth/signup', 'auth/verify-otp', 'auth/resend-code',
  'auth/forgot-password', 'auth/reset-password', 'auth/apple', 'auth/google', 'auth/refresh'])

const ROOT = join(process.cwd(), 'src/app/api/app/v1')
function routes(dir = ROOT, base = ''): string[] {
  return readdirSync(dir).filter(n => statSync(join(dir, n)).isDirectory()).flatMap(n => {
    const here = base ? `${base}/${n}` : n
    return [...(existsSync(join(dir, n, 'route.ts')) ? [here] : []), ...routes(join(dir, n), here)]
  })
}
type Handler = (req: NextRequest, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const
async function each(f: (route: string, method: string, call: (o?: { token?: string; raw?: string | FormData; ids?: Record<string, string>; query?: string }) => Promise<{ status: number; body: unknown }>) => Promise<void>) {
  for (const route of routes()) {
    const mod = await import(`@/app/api/app/v1/${route}/route`) as Record<string, Handler>
    for (const method of METHODS) {
      if (!mod[method]) continue
      await f(route, method, async ({ token, raw = '{}', ids = {}, query = '' } = {}) => {
        const res = await mod[method](new NextRequest(`http://localhost/api/app/v1/x${query}`, {
          method, ...(method === 'GET' ? {} : { body: raw }),
          headers: { ...(typeof raw === 'string' && { 'content-type': 'application/json' }), 'x-forwarded-for': '203.0.113.77', ...(token ? { authorization: `Bearer ${token}` } : {}) },
        }), { params: Promise.resolve(ids) })
        // (any answer, good or bad: kept by no phone, proxy or CDN)
        assert.equal(res.headers.get('cache-control'), 'private, no-store', `${method} ${route}`)
        return { status: res.status, body: await res.json().catch(() => null) }
      })
    }
  }
}

// (on, so that its routes are tried too: switched off they all say `off`, whoever asks)
if (LOCAL) Object.assign(process.env, { PRO_EDIT: 'on', PRO_EDIT_USERS: 'all' })
const users: string[] = []
const file = () => { const f = new FormData(); f.append('file', new File(['x'], 'a.png', { type: 'image/png' })); return f }
let videoA: string, clipA: string, kitA: string
/** A new signed-in account (each has its own 120 calls a minute) */
async function person(): Promise<{ id: string; token: string }> {
  const sql = (await import('@/lib/db')).default
  const { POST } = await import('@/app/api/app/v1/auth/password/route')
  const { hashPassword } = await import('@/modules/auth/password')
  const email = `sec-${crypto.randomUUID()}@example.test`
  const [u] = await sql`INSERT INTO users (email, name, "emailVerified", password_hash, plan) VALUES (${email}, 'Sec', now(), ${await hashPassword('Test-pass-1234!')}, 'creator') RETURNING id`
  users.push(u.id as string)
  const res = await POST(new NextRequest('http://localhost/x', { method: 'POST', body: JSON.stringify({ email, password: 'Test-pass-1234!', platform: 'ios' }), headers: { 'x-forwarded-for': '203.0.113.77' } }))
  assert.equal(res.status, 200)
  return { id: u.id as string, token: (await res.json()).accessToken }
}
let a: { id: string; token: string }

before(async () => {
  if (!LOCAL) return
  const sql = (await import('@/lib/db')).default
  a = await person()
  ;[{ id: videoA }] = await sql`INSERT INTO videos (user_id, source_type, title, status, duration_ms, storage_path) VALUES (${a.id}, 'upload', 'Secret title', 'ready', 600000, ${`raw/${a.id}/v.mp4`}) RETURNING id`
  ;[{ id: clipA }] = await sql`INSERT INTO clips (video_id, start_ms, end_ms, title, status, output_storage_path) VALUES (${videoA}, 1000, 31000, 'Secret clip', 'exported', ${`exports/${a.id}/c.mp4`}) RETURNING id`
  kitA = (await (await import('@/server/services/brandKits')).createBrandKit(a.id, { name: 'Secret kit' })).id
})
after(async () => {
  if (!LOCAL) return
  const sql = (await import('@/lib/db')).default
  for (const id of users) await sql`DELETE FROM users WHERE id = ${id}`
  await sql.end({ timeout: 2 })
})

test('without a sign-in, every address but the open ones refuses', db, async () => {
  const seen: string[] = []
  await each(async (route, method, call) => {
    if (OPEN.has(route)) { seen.push(route); return }
    const r = await call({ ids: { videoId: videoA, clipId: clipA, kitId: kitA } })
    assert.deepEqual([r.status, AppError.parse(r.body).code], [401, 'token_missing'], `${method} ${route}`)
  })
  assert.deepEqual([...new Set(seen)].sort(), [...OPEN].sort(), 'an open address is gone: take it off the list')
})

const ID = crypto.randomUUID(), EDIT = { base: 'x'.repeat(32), segments: [{ id: ID, start_ms: 0, end_ms: 900, layout: 'vertical', sort_order: 0, crop_boxes: [] }], captionStyle: {}, layers: null, textOverlays: [], audioTracks: [], transitions: [], overlays: [] }
/** What the newer tools ask for: silences, clean sound, AI B-roll, hooks */
const FITS = { start_ms: 0, end_ms: 5000, id: null, words: [{ word: 'hi', start_ms: 0, end_ms: 500 }], queries: ['a'], ref: 'coverr:x', part: 'p', shot: { said: 'x' }, action: 'remove', do: 'make', set: 's', choice: {} }
test('account B gets nothing of account A on any address with an id, and changes nothing', db, async () => {
  const sql = (await import('@/lib/db')).default
  const b = await person()
  const state = async () => JSON.stringify([
    await sql`SELECT * FROM videos WHERE id = ${videoA}`, await sql`SELECT * FROM clips WHERE id = ${clipA}`, await sql`SELECT * FROM brand_kits WHERE id = ${kitA}`,
    await sql`SELECT count(*) FROM jobs WHERE payload->>'video_id' = ${videoA} OR payload->>'clip_id' = ${clipA}`])
  const was = await state()
  let tried = 0
  await each(async (route, method, call) => {
    if (!route.includes('[')) return
    tried++
    // (a body each of these accepts, so it is the owner check that answers)
    const r = await call({ token: b.token, ids: { videoId: videoA, clipId: clipA, kitId: kitA, chatId: clipA }, raw: /(logo|font|photo)$/.test(route) ? file() : route.startsWith('pro-edit/') ? JSON.stringify({ prompt: 'Mine now', id: clipA }) : route.endsWith('/edit') ? JSON.stringify(EDIT) : route.endsWith('/captions') ? JSON.stringify({ id: clipA, field: 'word', text: 'Mine now', job: clipA }) : route.startsWith('brand-kits/') ? JSON.stringify({ handle: 'mine', url: 'https://example.com' }) : JSON.stringify({ title: method === 'PATCH' || route.endsWith('/brolls/file') ? 'Mine now' : route === 'videos/[videoId]/clips' ? 'x' : true, favorite: true, count: 3, startMs: 0, endMs: 5000, kit: null, query: 'funny', pay: route.endsWith('/clean-sound') ? 1 : true, ...FITS }) })
    assert.deepEqual([r.status, AppError.parse(r.body).code], [404, 'not_found'], `${method} ${route}: ${JSON.stringify(r.body)}`)
    assert.ok(!JSON.stringify(r.body).includes('Secret'), `${method} ${route}`)
  })
  assert.ok(tried >= 10, `${tried} addresses with an id`)
  assert.equal(await state(), was)
})

test('B’s lists never show A’s things, and A’s upload key is refused', db, async () => {
  const b = await person()
  const key = `raw/${a.id}/v.mp4`
  await each(async (route, method, call) => {
    if (OPEN.has(route) || route.includes('[')) return
    if (method === 'GET') {
      const r = await call({ token: b.token, query: `?videoId=${videoA}&video=${videoA}&userId=${a.id}` })
      assert.ok(r.status < 500 && !JSON.stringify(r.body).includes('Secret') && !JSON.stringify(r.body).includes(a.id), `${method} ${route}: ${JSON.stringify(r.body)}`)
    } else if (/^uploads\/(parts|finish|abort)$/.test(route)) {
      const r = await call({ token: b.token, raw: JSON.stringify({ key, uploadId: 'u1', partNumbers: [1], parts: [{ partNumber: 1, etag: 'x' }], name: 'v.mp4', size: 1000, type: 'video/mp4' }) })
      assert.equal(r.status, 403, `${method} ${route}: ${r.status} ${JSON.stringify(r.body)}`)
    }
  })
})

test('bad input on every address is a clear 4xx, never a server error', db, async () => {
  const long = 'x'.repeat(5000)
  const BAD = ['', 'not json', 'null', '[]', '"text"', '{"__proto__":{"a":1}}',
    JSON.stringify(Object.fromEntries(['email', 'password', 'code', 'idToken', 'refreshToken', 'name', 'key', 'uploadId', 'url', 'token', 'title', 'confirm', 'current', 'next'].map(k => [k, long]))),
    JSON.stringify({ email: { $ne: 1 }, password: [], size: -1, durationMs: 'x', partNumbers: [-1], count: 1e9, favorite: 'yes', url: 'file:///etc/passwd', title: '\u0000' })]
  const wrong: string[] = []
  for (const raw of BAD) {
    const { token } = await person()
    await each(async (route, method, call) => {
      if (route === 'auth/signout') return   // (takes no input, and would end this sign-in)
      for (const ids of route.includes('[') ? [{ videoId: 'nope', clipId: "1' OR '1'='1", kitId: 'nope' }, { videoId: '\u0000', clipId: long, kitId: '\u0000' }] : [{}]) {
        const r = await call({ token: OPEN.has(route) ? undefined : token, raw, ids, query: '?limit=-1&before=x&platform=%00&cursor=%27' })
        if (r.status >= 500 || (r.status >= 400 && !AppError.safeParse(r.body).success)) wrong.push(`${method} ${route} ${raw.slice(0, 30)} → ${r.status} ${JSON.stringify(r.body)?.slice(0, 120)}`)
      }
    })
  }
  assert.deepEqual(wrong, [])
})
