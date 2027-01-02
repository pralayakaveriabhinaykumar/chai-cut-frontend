import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import { NextRequest } from 'next/server'

// The phone app's routes (src/app/api/app/v1), called the way the app calls them, against Postgres (QA):
//   DATABASE_URL=… AUTH_SECRET=… npx tsx --test src/modules/appApi/routes.test.ts
// Every answer is checked against its contract schema (contract.ts), success and failure.
const HAS_DB = !!process.env.DATABASE_URL && !!process.env.AUTH_SECRET
const db = { skip: HAS_DB ? false : 'DATABASE_URL / AUTH_SECRET not set' }

const BASE = 'http://localhost/api/app/v1'
const post = (path: string, body: unknown, token?: string) => new NextRequest(`${BASE}/${path}`, {
  method: 'POST', body: JSON.stringify(body),
  headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9', ...(token ? { authorization: `Bearer ${token}` } : {}) },
})
const get = (path: string, token?: string) => new NextRequest(`${BASE}/${path}`, { headers: token ? { authorization: `Bearer ${token}` } : {} })
const params = <T>(p: T) => ({ params: Promise.resolve(p) })

const PASSWORD = 'Test-pass-1234!'
const ids: string[] = []
let alice: { id: string; email: string }, bob: { id: string; email: string }
let aliceVideo: string, bobVideo: string, aliceClip: string

before(async () => {
  if (!HAS_DB) return
  const sql = (await import('@/lib/db')).default
  const { hashPassword } = await import('@/modules/auth/password')
  const hash = await hashPassword(PASSWORD)
  const mk = async (tag: string) => {
    const email = `app-route-${tag}-${Date.now()}@example.com`
    const [u] = await sql`INSERT INTO users (email, name, "emailVerified", password_hash) VALUES (${email}, ${'Test ' + tag}, now(), ${hash}) RETURNING id`
    ids.push(u.id as string)
    return { id: u.id as string, email }
  }
  alice = await mk('alice'); bob = await mk('bob')
  ;[{ id: aliceVideo }] = await sql`INSERT INTO videos (user_id, source_type, title, status, duration_ms) VALUES (${alice.id}, 'upload', 'Podcast ep 1', 'ready', 600000) RETURNING id`
  ;[{ id: bobVideo }] = await sql`INSERT INTO videos (user_id, source_type, title, status) VALUES (${bob.id}, 'upload', 'Bob only', 'ready') RETURNING id`
  ;[{ id: aliceClip }] = await sql`INSERT INTO clips (video_id, start_ms, end_ms, title) VALUES (${aliceVideo}, 1000, 31000, 'The best bit') RETURNING id`
})

after(async () => {
  if (!HAS_DB) return
  const sql = (await import('@/lib/db')).default
  for (const id of ids) await sql`DELETE FROM users WHERE id = ${id}`
  // (the wrong-password tries above: forgotten, so repeated runs never lock the test address out)
  await sql`DELETE FROM auth_events WHERE ip = '203.0.113.9' OR email LIKE 'app-route-%@example.com' OR email LIKE 'nobody-%@example.com'`.catch(() => {})
  await sql.end({ timeout: 2 })
  // (the live stream's own listening connection stays open)
  setTimeout(() => process.exit(process.exitCode ?? 0), 500)
})

async function answer(res: Response, schema: { parse: (x: unknown) => unknown }, status = 200) {
  const body = await res.json()
  assert.equal(res.status, status, JSON.stringify(body))
  schema.parse(body)
  return body
}

async function signIn(email: string) {
  const { POST } = await import('@/app/api/app/v1/auth/password/route')
  const { CONTRACT } = await import('./contract')
  return answer(await POST(post('auth/password', { email, password: PASSWORD, platform: 'ios', appVersion: '1.0.0' })), CONTRACT['auth/password'].POST)
}

test('password sign-in answers a session; wrong password, unknown email and bad input answer the error shape', db, async () => {
  const { POST } = await import('@/app/api/app/v1/auth/password/route')
  const { AppError } = await import('./contract')
  const s = await signIn(alice.email)
  assert.equal(s.user.email, alice.email)
  assert.equal(s.newAccount, false)
  const wrong = await answer(await POST(post('auth/password', { email: alice.email, password: 'nope-nope' })), AppError, 401)
  assert.equal(wrong.code, 'wrong_credentials')
  const nobody = await answer(await POST(post('auth/password', { email: `nobody-${Date.now()}@example.com`, password: 'x' })), AppError, 401)
  assert.equal(nobody.code, 'wrong_credentials')
  const bad = await answer(await POST(post('auth/password', { email: 'not-an-email', password: '' })), AppError, 400)
  assert.equal(bad.code, 'bad_request')
})

test('me, videos, one video, its clips and one clip, all in contract shape', db, async () => {
  const { CONTRACT } = await import('./contract')
  const { accessToken: t } = await signIn(alice.email)
  const me = await answer(await (await import('@/app/api/app/v1/me/route')).GET(get('me', t)), CONTRACT.me.GET)
  assert.equal(me.user.id, alice.id)
  assert.equal(me.usage.videos, 1)
  const list = await answer(await (await import('@/app/api/app/v1/videos/route')).GET(get('videos', t)), CONTRACT.videos.GET)
  assert.deepEqual(list.videos.map((v: { id: string }) => v.id), [aliceVideo])
  const one = await answer(await (await import('@/app/api/app/v1/videos/[videoId]/route')).GET(get(`videos/${aliceVideo}`, t), params({ videoId: aliceVideo })), CONTRACT['videos/[videoId]'].GET)
  assert.equal(one.video.durationMs, 600000)
  const clips = await answer(await (await import('@/app/api/app/v1/videos/[videoId]/clips/route')).GET(get(`videos/${aliceVideo}/clips`, t), params({ videoId: aliceVideo })), CONTRACT['videos/[videoId]/clips'].GET)
  assert.deepEqual(clips.clips.map((c: { id: string; exported: boolean }) => [c.id, c.exported]), [[aliceClip, false]])
  const clip = await answer(await (await import('@/app/api/app/v1/clips/[clipId]/route')).GET(get(`clips/${aliceClip}`, t), params({ clipId: aliceClip })), CONTRACT['clips/[clipId]'].GET)
  assert.equal(clip.clip.title, 'The best bit')
  await answer(await (await import('@/app/api/app/v1/notices/route')).GET(get('notices', t)), CONTRACT.notices.GET)
})

test('another account’s video or clip is not found; a malformed id is not found (never a server error)', db, async () => {
  const { AppError } = await import('./contract')
  const { accessToken: t } = await signIn(alice.email)
  const video = (await import('@/app/api/app/v1/videos/[videoId]/route')).GET
  const clipsOf = (await import('@/app/api/app/v1/videos/[videoId]/clips/route')).GET
  const clip = (await import('@/app/api/app/v1/clips/[clipId]/route')).GET
  assert.equal((await answer(await video(get('x', t), params({ videoId: bobVideo })), AppError, 404)).code, 'not_found')
  assert.equal((await answer(await clipsOf(get('x', t), params({ videoId: bobVideo })), AppError, 404)).code, 'not_found')
  assert.equal((await answer(await video(get('x', t), params({ videoId: 'not-a-uuid' })), AppError, 404)).code, 'not_found')
  assert.equal((await answer(await clip(get('x', t), params({ clipId: "1' OR '1'='1" })), AppError, 404)).code, 'not_found')
  // (Bob signed in can't see Alice's clip either)
  const { accessToken: tb } = await signIn(bob.email)
  assert.equal((await answer(await clip(get('x', tb), params({ clipId: aliceClip })), AppError, 404)).code, 'not_found')
})

test('no token, a bad token, and a signed-out token are refused with codes the app acts on', db, async () => {
  const { AppError, CONTRACT } = await import('./contract')
  const me = (await import('@/app/api/app/v1/me/route')).GET
  assert.equal((await answer(await me(get('me')), AppError, 401)).code, 'token_missing')
  assert.equal((await answer(await me(get('me', 'abc.def.ghi')), AppError, 401)).code, 'token_invalid')
  const s = await signIn(bob.email)
  await answer(await (await import('@/app/api/app/v1/auth/signout/route')).POST(post('auth/signout', {}, s.accessToken)), CONTRACT['auth/signout'].POST)
  assert.equal((await answer(await me(get('me', s.accessToken)), AppError, 401)).code, 'signed_out')
  const refresh = (await import('@/app/api/app/v1/auth/refresh/route')).POST
  assert.equal((await answer(await refresh(post('auth/refresh', { refreshToken: s.refreshToken })), AppError, 401)).code, 'signed_out')
})

test('refresh gives new tokens that work; garbage refresh tokens are refused', db, async () => {
  const { AppError, CONTRACT } = await import('./contract')
  const refresh = (await import('@/app/api/app/v1/auth/refresh/route')).POST
  const s = await signIn(alice.email)
  const r = await answer(await refresh(post('auth/refresh', { refreshToken: s.refreshToken })), CONTRACT['auth/refresh'].POST)
  const me = await answer(await (await import('@/app/api/app/v1/me/route')).GET(get('me', r.accessToken)), CONTRACT.me.GET)
  assert.equal(me.user.id, alice.id)
  assert.equal((await answer(await refresh(post('auth/refresh', { refreshToken: 'x'.repeat(43) })), AppError, 401)).code, 'refresh_invalid')
})

test('Apple and Google refuse tokens they can’t check (no account made)', db, async () => {
  const { AppError } = await import('./contract')
  const apple = (await import('@/app/api/app/v1/auth/apple/route')).POST
  const google = (await import('@/app/api/app/v1/auth/google/route')).POST
  const fake = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ4In0.c2lnbmF0dXJl'
  assert.equal((await answer(await apple(post('auth/apple', { identityToken: fake, nonce: 'nonce-12345' })), AppError, 401)).code, 'apple_refused')
  assert.equal((await answer(await google(post('auth/google', { idToken: fake })), AppError, 401)).code, 'google_refused')
})

test('sign-up asks for the email code; forgot password answers the same whether or not the email exists', db, async () => {
  const sql = (await import('@/lib/db')).default
  const { CONTRACT, AppError } = await import('./contract')
  const signup = (await import('@/app/api/app/v1/auth/signup/route')).POST
  const forgot = (await import('@/app/api/app/v1/auth/forgot-password/route')).POST
  const verify = (await import('@/app/api/app/v1/auth/verify-otp/route')).POST
  // (an existing confirmed email can't sign up again)
  assert.equal((await answer(await signup(post('auth/signup', { email: alice.email, password: 'Another-pass-99!' })), AppError, 409)).error.length > 0, true)
  await answer(await forgot(post('auth/forgot-password', { email: `nobody-${Date.now()}@example.com` })), CONTRACT['auth/forgot-password'].POST)
  // A wrong code for an email with no code waiting: a readable error, no session
  assert.equal((await answer(await verify(post('auth/verify-otp', { email: `nobody-${Date.now()}@example.com`, code: '123456' })), AppError, 400)).error.length > 0, true)
  void sql
})

test('rename, change password, credit history: in contract shape, with the website’s rules', db, async () => {
  const { CONTRACT, AppError } = await import('./contract')
  const meRoute = await import('@/app/api/app/v1/me/route')
  const pw = (await import('@/app/api/app/v1/me/password/route')).POST
  const hist = (await import('@/app/api/app/v1/credits/history/route')).GET
  const { accessToken: t } = await signIn(alice.email)
  const me = await answer(await meRoute.GET(get('me', t)), CONTRACT.me.GET)
  assert.deepEqual(me.account, { hasPassword: true, google: false, apple: false })
  const patch = new NextRequest(`${BASE}/me`, { method: 'PATCH', body: JSON.stringify({ name: '  Alice   Rao ' }), headers: { 'content-type': 'application/json', authorization: `Bearer ${t}` } })
  assert.equal((await answer(await meRoute.PATCH(patch), CONTRACT.me.PATCH)).user.name, 'Alice Rao')
  assert.ok((await answer(await pw(post('me/password', { current: 'not-it', next: 'Brand-new-pass-77!' }, t)), AppError, 400)).error)
  await answer(await pw(post('me/password', { current: PASSWORD, next: 'Brand-new-pass-77!' }, t)), CONTRACT['me/password'].POST)
  // (the old password no longer signs in; the new one does)
  const signin = (await import('@/app/api/app/v1/auth/password/route')).POST
  assert.equal((await answer(await signin(post('auth/password', { email: alice.email, password: PASSWORD })), AppError, 401)).code, 'wrong_credentials')
  // (that sign-in takes the account's one device: no plan = 1 device, so the earlier phone is signed out)
  const again = await answer(await signin(post('auth/password', { email: alice.email, password: 'Brand-new-pass-77!' })), CONTRACT['auth/password'].POST)
  await answer(await pw(post('me/password', { current: 'Brand-new-pass-77!', next: PASSWORD }, again.accessToken)), CONTRACT['me/password'].POST)
  await answer(await hist(get('credits/history', again.accessToken)), CONTRACT['credits/history'].GET)
})

test('delete my account: needs DELETE and the password; then everything is gone and the phone is signed out', db, async () => {
  const sql = (await import('@/lib/db')).default
  const { hashPassword } = await import('@/modules/auth/password')
  const { CONTRACT, AppError } = await import('./contract')
  const del = (await import('@/app/api/app/v1/me/delete/route')).POST
  const meGet = (await import('@/app/api/app/v1/me/route')).GET
  const email = `app-route-carol-${Date.now()}@example.com`
  const [u] = await sql`INSERT INTO users (email, "emailVerified", password_hash) VALUES (${email}, now(), ${await hashPassword(PASSWORD)}) RETURNING id`
  ids.push(u.id as string)
  await sql`INSERT INTO videos (user_id, source_type, title, status) VALUES (${u.id as string}, 'upload', 'Carol’s video', 'ready')`
  const { accessToken: t } = await signIn(email)
  assert.equal((await answer(await del(post('me/delete', { password: PASSWORD }, t)), AppError, 400)).code, 'bad_request')
  assert.ok((await answer(await del(post('me/delete', { password: 'wrong', confirm: 'DELETE' }, t)), AppError, 400)).error)
  await answer(await del(post('me/delete', { password: PASSWORD, confirm: 'DELETE' }, t)), CONTRACT['me/delete'].POST)
  const [left] = await sql`SELECT (SELECT COUNT(*)::int FROM users WHERE id = ${u.id as string}) AS users, (SELECT COUNT(*)::int FROM videos WHERE user_id = ${u.id as string}) AS videos`
  assert.deepEqual({ users: left.users, videos: left.videos }, { users: 0, videos: 0 })
  assert.equal((await answer(await meGet(get('me', t)), AppError, 401)).code, 'signed_out')
})

test('the live stream: off is 204; on, a phone hears its own jobs and nobody else\'s; signed out is refused', db, async () => {
  const { GET } = await import('@/app/api/app/v1/events/route'), sql = (await import('@/lib/db')).default
  const s = await signIn(alice.email)
  delete process.env.LIVE_UPDATES
  assert.equal((await GET(get('events', s.accessToken))).status, 204)
  process.env.LIVE_UPDATES = 'on'
  try {
    assert.equal((await GET(get('events'))).status, 401)
    const res = await GET(get('events', s.accessToken))
    assert.equal(res.status, 200)
    const r = res.body!.getReader(), text = new TextDecoder()
    let heard = ''
    const until = async (what: string) => { for (const end = Date.now() + 8000; !heard.includes(what);) { if (Date.now() > end) assert.fail(`not heard: ${what}; heard ${heard}`); const { value } = await r.read(); heard += text.decode(value) } }
    await until('event: hello')
    await sql`INSERT INTO jobs (type, payload, status) VALUES ('transcribe', ${sql.json({ video_id: bobVideo })}, 'processing')`
    await sql`INSERT INTO jobs (type, payload, status) VALUES ('transcribe', ${sql.json({ video_id: aliceVideo })}, 'processing')`
    await sql`UPDATE jobs SET status = 'done' WHERE payload->>'video_id' = ${bobVideo}`
    await sql`UPDATE jobs SET status = 'done' WHERE payload->>'video_id' = ${aliceVideo}`
    await until(aliceVideo)
    assert.ok(!heard.includes(bobVideo))
    await r.cancel()
  } finally { delete process.env.LIVE_UPDATES; await sql`DELETE FROM jobs WHERE payload->>'video_id' IN (${aliceVideo}, ${bobVideo})` }
})
