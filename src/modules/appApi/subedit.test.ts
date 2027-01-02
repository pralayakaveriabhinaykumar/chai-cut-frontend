import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'
import { NextRequest } from 'next/server'

// Sub-edit from the phone (plan 6.1). Needs a LOCAL Postgres, as security.test.ts. Storage is a stand-in
const LOCAL = /@(127\.0\.0\.1|localhost)[:/]/.test(process.env.DATABASE_URL ?? '') && !!process.env.AUTH_SECRET
const db = { skip: LOCAL ? false : 'needs a local database' }
/* eslint-disable @typescript-eslint/no-explicit-any */
const id = () => crypto.randomUUID()
let user = '', other = '', token = '', theirs = '', clip = '', second = ''
const kept = new Map<string, string>()
const q = async () => (await import('@/lib/db')).default

before(async () => {
  if (!LOCAL) return
  const { r2 } = await import('@/lib/r2')
  ;(r2 as any).send = async (c: any) => {
    const name = c.constructor.name, key = c.input.Key
    if (name === 'PutObjectCommand') kept.set(key, c.input.Body)
    if (name === 'DeleteObjectCommand') kept.delete(key)
    if (name === 'HeadObjectCommand') return { ContentLength: 1000 }
    if (name === 'GetObjectCommand') { if (!kept.has(key)) throw new Error('NoSuchKey'); return { Body: { transformToString: async () => kept.get(key) } } }
    return {}
  }
  const sql = await q(), { issueSession } = await import('./tokens')
  const mk = async () => { const [{ id: u }] = await sql<{ id: string }[]>`INSERT INTO users (email, plan, "emailVerified") VALUES (${`sub-${id()}@x.test`}, 'creator', now()) RETURNING id`; return [u, (await issueSession(u, { platform: 'android' })).accessToken] }
  ;[user, token] = await mk(); [other, theirs] = await mk()
  const [{ id: video }] = await sql<{ id: string }[]>`INSERT INTO videos (user_id, source_type, storage_path, status, duration_ms, title) VALUES (${user}, 'upload', 'raw/a.mp4', 'ready', 600000, 'V') RETURNING id`
  const mc = async () => (await sql<{ id: string }[]>`INSERT INTO clips (video_id, title, start_ms, end_ms, status) VALUES (${video}, 'C', 10000, 20000, 'done') RETURNING id`)[0].id
  clip = await mc(); second = await mc()
})
after(async () => { if (!LOCAL) return; const sql = await q(); await sql`DELETE FROM jobs WHERE payload->>'clip_id' IN (${clip}, ${second})`; await sql`DELETE FROM users WHERE id IN (${user}, ${other})`; await sql.end({ timeout: 2 }) })

const send = async (r: any, method: string, b?: unknown, { as = token, key, on = clip }: { as?: string; key?: string; on?: string } = {}): Promise<{ status: number; body: any }> => {
  const zip = b instanceof Uint8Array
  const res = await r[method](new NextRequest('http://localhost/x', { method, ...(b !== undefined && { body: zip ? b as never : JSON.stringify(b) }), headers: { authorization: `Bearer ${as}`, ...(key && { 'idempotency-key': key }), ...(zip && { 'content-encoding': 'gzip' }) } }), { params: Promise.resolve({ clipId: on }) })
  return { status: res.status, body: await res.json() }
}
const state = () => import('@/app/api/app/v1/clips/[clipId]/subedit/route')
const plan = () => import('@/app/api/app/v1/clips/[clipId]/subedit/plan/route')
const reading = () => import('@/app/api/app/v1/clips/[clipId]/subedit/reading/route')
const jobs = async (c = clip) => (await q())`SELECT id, status, payload FROM jobs WHERE type = 'track_subjects' AND payload->>'clip_id' = ${c}`
/** One person, seen all through the clip */
const cast = (version: number) => {
  const frames = Array.from({ length: 120 }, (_, i) => ({ t: 10_000 + (i * 1000) / 12, s: [{ p: 0, x: 0.7, y: 0.2, w: 0.1, h: 0.2, m: 0.1, k: 'f', q: 120.5, a: 0.4, v: 0.2, s: 1.2, yw: 3.5, sm: 1.1, mw: 0.4 }], n: 1 }))
  return { version: 2, reader: { kind: 'device', version, portOf: 'x', groups: [] }, fps: 12, width: 1920, height: 1080, startMs: 10_000, endMs: 20_000, cuts: [], picture: null, voice: frames.map(() => 0.5), people: [{ id: 0, thumb: null, seenMs: 9000, alive: true, bestMs: 15_000, bestBox: [0.7, 0.2, 0.1, 0.2] }], frames, voices: [{ p: 0, like: [0.9] }], voiceStep: 400, crowd: null }
}

test('read on the phone, then planned here: the plan frames the person, and nothing of the reading comes back', db, async () => {
  assert.equal((await send(await plan(), 'POST', { range: [10000, 20000], options: [{}] })).body.code, 'no_reading')
  const may = await send(await reading(), 'POST', { check: true })
  assert.deepEqual([may.status, may.body.startMs, may.body.endMs, typeof may.body.tryId], [200, 10000, 20000, 'string'], JSON.stringify(may.body))
  const sent = await send(await reading(), 'POST', gzipSync(JSON.stringify({ cast: cast(may.body.reader), tryId: may.body.tryId })))
  assert.deepEqual([sent.status, sent.body.read?.people.length], [200, 1], JSON.stringify(sent.body))
  assert.ok(!/subedit\/|frames/.test(JSON.stringify((await send(await state(), 'GET')).body)))
  const p = await send(await plan(), 'POST', { range: [10000, 20000], options: [{}, { style: 'film' }] })
  assert.equal(p.status, 200, JSON.stringify(p.body))
  const [one] = p.body.plans[0].parts, k = one.slotKfs[0][0]
  assert.deepEqual([p.body.plans.length, one.layout, k.x < 0.75 && k.x + k.w > 0.75], [2, 'vertical', true])
  assert.equal((await send(await plan(), 'POST', { range: [0, 20000], options: [{}] })).body.code, 'moved')
  assert.ok('cutaway' in (await send(await plan(), 'POST', { range: [10000, 20000], options: [{}], tap: { person: 0, atMs: 15000 } })).body)
})

test('a reading by a reader this server doesn’t know, or not a reading: refused, the one kept stays', db, async () => {
  const was = [...kept.keys()]
  const old = await send(await reading(), 'POST', { cast: cast(1) })
  assert.deepEqual([old.status, old.body.code], [400, 'reading_refused'])
  for (const b of [{}, { cast: 'x' }, new Uint8Array([1, 2, 3])]) assert.equal((await send(await reading(), 'POST', b)).status, 400)
  assert.deepEqual([...kept.keys()], was)
  for (const b of [null, { range: [10000, 20000] }, { options: [{ follow: 'x' }], range: [10000, 20000] }, { options: [{}], range: [5, 1] }]) assert.equal((await send(await plan(), 'POST', b)).status, 400)
})

test('the phone can’t read it: our server does, once for two presses, only reading; stopped when asked', db, async () => {
  const { clipVersion } = await import('@/server/services/clipVersion'), version = await clipVersion(second)
  const a = await send(await state(), 'POST', { style: 'podcast' }, { key: 'subedit-key-1', on: second }), b = await send(await state(), 'POST', { style: 'podcast' }, { key: 'subedit-key-1', on: second }), c = await send(await state(), 'POST', {}, { key: 'subedit-key-2', on: second })
  assert.deepEqual([a.status, a.body.job?.status, b.body.job?.status, c.body.job?.status], [200, 'queued', 'queued', 'queued'], JSON.stringify(a.body))
  const made = await jobs(second)
  assert.deepEqual([made.length, made[0].payload.read_only, a.body.options?.style], [1, true, 'podcast'])
  assert.equal((await send(await state(), 'DELETE', undefined, { on: second })).body.job.status, 'stopped')
  // (the editor open on the phone meanwhile can still save: a reading changes nothing of the edit)
  assert.equal(await clipVersion(second), version)
})

test('somebody else’s clip: not found, on every address', db, async () => {
  const sql = await q(), n = (await sql`SELECT count(*)::int AS n FROM subedit_device_tries WHERE clip_id = ${clip}`)[0].n
  for (const [r, m, b] of [[state, 'GET'], [state, 'POST', {}], [state, 'DELETE'], [plan, 'POST', { range: [10000, 20000], options: [{}] }], [reading, 'POST', { check: true }], [reading, 'POST', { cast: cast(7) }]] as const) assert.equal((await send(await r(), m, b, { as: theirs })).status, 404, m)
  assert.deepEqual([(await jobs()).length, (await sql`SELECT count(*)::int AS n FROM subedit_device_tries WHERE clip_id = ${clip}`)[0].n], [0, n])
  assert.equal((await send(await state(), 'GET', undefined, { on: 'x' })).status, 404)
})
