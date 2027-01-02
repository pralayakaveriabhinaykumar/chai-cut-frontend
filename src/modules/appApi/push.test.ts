import { test, after } from 'node:test'
import assert from 'node:assert/strict'

// Phone notifications (push.ts). Wording and sending run anywhere (Expo is faked); the sweep needs Postgres (QA):
//   DATABASE_URL=… AUTH_SECRET=… npx tsx --test src/modules/appApi/push.test.ts
const HAS_DB = !!process.env.DATABASE_URL && !!process.env.AUTH_SECRET
const db = { skip: HAS_DB ? false : 'DATABASE_URL / AUTH_SECRET not set' }

const TOKEN = 'ExponentPushToken[abcdefghijklmn12345]'

test('only Expo push tokens are taken', async () => {
  const { looksLikeExpoToken } = await import('./push')
  assert.equal(looksLikeExpoToken(TOKEN), true)
  assert.equal(looksLikeExpoToken('ExpoPushToken[xyzxyzxyzxyz9]'), true)
  for (const bad of ['', 'abc', 'ExponentPushToken[]', 'ExponentPushToken[short]', 'fcm:abcdefghijklmnop']) assert.equal(looksLikeExpoToken(bad), false, bad)
})

test('the notification says what the website’s notices say, and opens the right screen', async () => {
  const { messageFor } = await import('./push')
  const base = { id: 'j1', videoId: 'v1', videoTitle: 'Podcast ep 4', clipId: null, clipTitle: null, made: null, refunded: 0 }
  const read = messageFor({ ...base, kind: 'reading', ok: true }, TOKEN)
  assert.deepEqual({ title: read.title, url: read.data.url }, { title: 'Your video is read', url: '/video/v1' })
  assert.match(read.body, /Podcast ep 4/)
  assert.equal(messageFor({ ...base, kind: 'clips', ok: true, made: 3 }, TOKEN).title, '3 clips are ready')
  const exp = messageFor({ ...base, kind: 'export', ok: true, clipId: 'c9', clipTitle: 'Best bit' }, TOKEN)
  assert.deepEqual({ title: exp.title, url: exp.data.url }, { title: 'Your reel is ready', url: '/clip/c9' })
  assert.doesNotMatch(JSON.stringify(messageFor({ ...base, kind: 'reading', ok: false, refunded: 15 }, TOKEN)), /upgrade|buy|plan/i)
})

test('sending: Expo’s answers counted; a token Expo says is gone is removed (DB)', db, async () => {
  const { sendExpo, registerToken } = await import('./push')
  const sql = (await import('@/lib/db')).default
  const [u] = await sql`INSERT INTO users (email, "emailVerified") VALUES (${`app-push-a-${Date.now()}@example.com`}, now()) RETURNING id`
  users.push(u.id as string)
  const gone = 'ExponentPushToken[goneGONEgone1234567]'
  await registerToken(u.id as string, 'sid-x', gone, 'ios')
  const calls: unknown[] = []
  const fake = async (_url: string, init: { body: string }) => {
    calls.push(JSON.parse(init.body))
    return { ok: true, status: 200, json: async () => ({ data: [{ status: 'ok' }, { status: 'error', details: { error: 'DeviceNotRegistered' } }] }) }
  }
  const out = await sendExpo([
    { to: TOKEN, title: 't', body: 'b', data: { url: '/', jobId: 'j' }, sound: 'default' },
    { to: gone, title: 't', body: 'b', data: { url: '/', jobId: 'j' }, sound: 'default' },
  ], fake)
  assert.deepEqual(out, { sent: 1, gone: [gone], again: [] })
  const [left] = await sql`SELECT COUNT(*)::int AS n FROM push_tokens WHERE token = ${gone}`
  assert.equal(left.n, 0)
})

const users: string[] = []
after(async () => {
  if (!HAS_DB) return
  const sql = (await import('@/lib/db')).default
  await sql`DELETE FROM jobs WHERE payload->>'video_id' IN (SELECT id::text FROM videos WHERE user_id = ANY(${users}))`
  await sql`DELETE FROM users WHERE id = ANY(${users})`
  await sql.end({ timeout: 2 })
})

test('the sweep tells a phone that’s signed in about a finished reading, once; a signed-out phone gets nothing (DB)', db, async () => {
  const sql = (await import('@/lib/db')).default
  const { pushSweep, registerToken } = await import('./push')
  const { issueSession, revokeSession } = await import('./tokens')
  const [u] = await sql`INSERT INTO users (email, "emailVerified") VALUES (${`app-push-b-${Date.now()}@example.com`}, now()) RETURNING id`
  const userId = u.id as string
  users.push(userId)
  const s = await issueSession(userId)
  const token = `ExponentPushToken[sweep${Date.now()}]`
  await registerToken(userId, s.sid, token, 'android')
  const [v] = await sql`INSERT INTO videos (user_id, source_type, title, status) VALUES (${userId}, 'upload', 'Sweep test', 'ready') RETURNING id`
  await sql`INSERT INTO jobs (type, payload, status) VALUES ('transcribe', ${sql.json({ video_id: v.id })}, 'done')`
  const sent: { to: string; title: string }[] = []
  const fake = async (_u: string, init: { body: string }) => {
    const batch = JSON.parse(init.body) as { to: string; title: string }[]
    sent.push(...batch)
    return { ok: true, status: 200, json: async () => ({ data: batch.map(() => ({ status: 'ok' })) }) }
  }
  await pushSweep(fake)
  const mine = sent.filter(m => m.to === token)
  assert.deepEqual(mine.map(m => m.title), ['Your video is read'])
  // (a second pass, or another copy of the website: not again)
  await pushSweep(fake)
  assert.equal(sent.filter(m => m.to === token).length, 1)
  // Signed out: a new finished job reaches no one
  await revokeSession(s.sid, 'signed_out')
  await sql`INSERT INTO jobs (type, payload, status) VALUES ('transcribe', ${sql.json({ video_id: v.id })}, 'done')`
  await pushSweep(fake)
  assert.equal(sent.filter(m => m.to === token).length, 1)
})

test('1,000 phones: a look with nothing to tell is 2 questions; a notice Expo did not take is sent again, and only to the phone that missed it (DB)', db, async () => {
  const sql = (await import('@/lib/db')).default, { pushSweep, looksLikeExpoToken } = await import('./push'), k = Date.now()
  const people = await sql`INSERT INTO users (email, "emailVerified") SELECT ${`app-push-k${k}-`} || i || '@example.com', now() FROM generate_series(1, 1000) i RETURNING id`
  users.push(...people.map(p => p.id as string))
  const ids = people.map(p => p.id as string)
  await sql`INSERT INTO user_sessions (id, user_id) SELECT ${`k${k}-`} || u, u::uuid FROM unnest(${ids}::text[]) u`
  await sql`INSERT INTO push_tokens (token, user_id, sid) SELECT 'ExponentPushToken[k' || replace(u, '-', '') || ']', u::uuid, ${`k${k}-`} || u FROM unnest(${ids}::text[]) u`
  const me = ids[0], one = `ExponentPushToken[k${me.replace(/-/g, '')}]`, two = `ExponentPushToken[second${k}]`
  assert.ok(looksLikeExpoToken(one))
  await sql`INSERT INTO push_tokens (token, user_id, sid) VALUES (${two}, ${me}, ${`k${k}-${me}`})`
  const got: string[] = []
  let busy = new Set<string>(), down = false
  const expo = async (_u: string, init: { body: string }) => {
    if (down) throw new Error('not reached')
    const b = JSON.parse(init.body) as { to: string }[]
    return { ok: true, status: 200, json: async () => ({ data: b.map(m => busy.has(m.to) ? { status: 'error', details: { error: 'MessageRateExceeded' } } : (got.push(m.to), { status: 'ok' })) }) }
  }
  await pushSweep(expo); got.length = 0
  const asked: string[] = [], debug = sql.options.debug
  sql.options.debug = (_c: number, q: string) => { asked.push(q) }
  await pushSweep(expo)
  sql.options.debug = debug
  assert.ok(asked.length > 0 && asked.length <= 3, `${asked.length} questions`)
  const [v] = await sql`INSERT INTO videos (user_id, source_type, title, status) VALUES (${me}, 'upload', 'Thousand', 'ready') RETURNING id`
  await sql`INSERT INTO jobs (type, payload, status) VALUES ('transcribe', ${sql.json({ video_id: v.id })}, 'done')`
  down = true; await pushSweep(expo); down = false
  assert.deepEqual(got, [])
  busy = new Set([two]); await pushSweep(expo); busy = new Set()
  assert.deepEqual(got, [one])
  await Promise.all([pushSweep(expo), pushSweep(expo), pushSweep(expo)])
  assert.deepEqual(got, [one, two])
})
