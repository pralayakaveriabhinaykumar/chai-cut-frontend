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

test('one person’s trouble is theirs alone: a database error, a notice Expo will not have, no result for a phone, a copy stopped before sending (DB)', db, async () => {
  const sql = (await import('@/lib/db')).default, { pushSweep } = await import('./push'), k = Date.now()
  const who: { id: string; token: string }[] = []
  for (const n of [1, 2, 3]) {
    const [u] = await sql`INSERT INTO users (email, "emailVerified") VALUES (${`app-push-t${k}-${n}@example.com`}, now()) RETURNING id`
    users.push(u.id as string); const token = `ExponentPushToken[t${n}-${k}]`, sid = `t${k}-${n}`
    await sql`INSERT INTO user_sessions (id, user_id, created_at) VALUES (${sid}, ${u.id}, now() - interval '1 hour')`
    await sql`INSERT INTO push_tokens (token, user_id, sid) VALUES (${token}, ${u.id}, ${sid})`
    who.push({ id: u.id as string, token })
  }
  const done = async () => { for (const w of who) {
    const [v] = await sql`INSERT INTO videos (user_id, source_type, title, status) VALUES (${w.id}, 'upload', 'Trouble', 'ready') RETURNING id`
    await sql`INSERT INTO jobs (type, payload, status) VALUES ('transcribe', ${sql.json({ video_id: v.id })}, 'done')`
  } }
  let got: string[] = [], refuse = '', silent = false
  const ours = new Set(who.map(w => w.token))
  const expo = async (_u: string, init: { body: string }) => {
    const b = JSON.parse(init.body) as { to: string }[]
    if (b.some(m => m.to === refuse)) return { ok: false, status: 400, json: async () => ({}) }
    if (silent) return { ok: true, status: 200, json: async () => ({}) }
    got.push(...b.map(m => m.to).filter(t => ours.has(t)))
    return { ok: true, status: 200, json: async () => ({ data: b.map(() => ({ status: 'ok' })) }) }
  }
  const all = who.map(w => w.token).sort()
  // the database refuses one person's claim
  await sql.unsafe(`CREATE OR REPLACE FUNCTION push_test_no() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.user_id = '${who[1].id}' THEN RAISE EXCEPTION 'no'; END IF; RETURN NEW; END $$; CREATE TRIGGER push_test_no BEFORE INSERT ON push_sent FOR EACH ROW EXECUTE FUNCTION push_test_no()`)
  await done()
  try { await pushSweep(expo) } finally { await sql.unsafe('DROP TRIGGER push_test_no ON push_sent; DROP FUNCTION push_test_no()') }
  assert.deepEqual(got.sort(), [all[0], all[2]])
  await pushSweep(expo); assert.deepEqual(got.sort(), all)
  // Expo answers 400 for a batch with this one in it
  got = []; refuse = who[0].token; await done(); await pushSweep(expo)
  assert.deepEqual(got.sort(), [all[1], all[2]])
  refuse = ''; await pushSweep(expo); assert.deepEqual(got.sort(), all)
  // Expo says nothing about them
  got = []; silent = true; await done(); await pushSweep(expo); silent = false
  await pushSweep(expo); assert.deepEqual(got.sort(), all)
  // a copy that stopped between its claim and sending: free again after two minutes
  got = []; await done(); let stop = true
  void pushSweep((async (u: string, i: { body: string }) => { if (stop) await new Promise(() => {}); return expo(u, i) }) as never)
  await new Promise(r => setTimeout(r, 1500)); stop = false
  await pushSweep(expo); assert.deepEqual(got, [])
  await sql`UPDATE push_sent SET sent_at = now() - interval '3 minutes' WHERE user_id = ANY(${who.map(w => w.id)}) AND NOT told`
  await pushSweep(expo); await pushSweep(expo); assert.deepEqual(got.sort(), all)
  // Expo so slow that the claims grow old while they are being sent: another copy looking meanwhile sends none of them
  got = []; await done(); let asked = 0
  await pushSweep((async (u: string, i: { body: string }) => {
    if (++asked === 1) return { ok: false, status: 400, json: async () => ({}) }
    if (asked === 3) { await pushSweep(expo); await pushSweep(expo) }
    const r = await expo(u, i)
    await sql`UPDATE push_sent SET sent_at = now() - interval '3 minutes' WHERE user_id = ANY(${who.map(w => w.id)}) AND NOT told`
    return r
  }) as never)
  assert.deepEqual(got.sort(), all)
  // signed in again only now: what was done before is no news
  await sql`DELETE FROM push_sent WHERE user_id = ${who[0].id}`
  await sql`UPDATE user_sessions SET created_at = now() WHERE user_id = ${who[0].id}`
  got = []; await pushSweep(expo); assert.deepEqual(got, [])
})
