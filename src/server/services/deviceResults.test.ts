import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { Limits } from '@/server/limits'
import { postDeviceResult, type DeviceResultsDeps } from './deviceResults'

const OWNER = '00000000-0000-4000-8000-0000000000a1'
const OTHER = '00000000-0000-4000-8000-0000000000b2'
const VID = '11111111-2222-4333-8444-555555555555'
const ON = { DEVICE_TASKS: 'faces:100,cuts:100,silence:100,thumbs:100,fingerprint:100' }

/** An in-memory store with the endpoint's version rule (the SQL is tested against Postgres below) */
function fakeDeps(o: { env?: Record<string, string | undefined>; durationMs?: number | null; allow?: DeviceResultsDeps['allow'] } = {}) {
  const rows = new Map<string, { version: number; data: unknown }>()
  const after: string[] = []
  const deps: DeviceResultsDeps = {
    env: o.env ?? ON,
    allow: o.allow ?? (async () => true),
    videoOf: async id => (id === VID ? { user_id: OWNER, duration_ms: o.durationMs === undefined ? 60_000 : o.durationMs } : null),
    store: async (videoId, task, version, data) => {
      const k = `${videoId}:${task}`
      const was = rows.get(k)
      if (was && was.version >= version) return false
      rows.set(k, { version, data })
      return true
    },
    afterStore: async (_u, _v, task) => { after.push(task) },
  }
  return { deps, rows, after }
}
const body = (o: Record<string, unknown> = {}) => JSON.stringify({ task: 'cuts', version: 1, data: { cuts_ms: [1000, 2000] }, ...o })

test('the owner stores a checked result', async () => {
  const { deps, rows, after } = fakeDeps()
  const r = await postDeviceResult(OWNER, VID, body(), deps)
  assert.equal(r.status, 200)
  assert.deepEqual(rows.get(`${VID}:cuts`), { version: 1, data: { cuts_ms: [1000, 2000] } })
  assert.deepEqual(after, ['cuts'])
})

test('owner only: another account gets 404 and nothing is stored', async () => {
  const { deps, rows } = fakeDeps()
  const r = await postDeviceResult(OTHER, VID, body(), deps)
  assert.equal(r.status, 404)
  assert.equal(rows.size, 0)
  assert.equal((await postDeviceResult(OWNER, 'not-a-uuid', body(), deps)).status, 404)
  assert.equal((await postDeviceResult(OWNER, '99999999-2222-4333-8444-555555555555', body(), deps)).status, 404)
})

test('boxes outside the frame and times outside the video are refused (400)', async () => {
  const { deps, rows } = fakeDeps()
  const outBox = await postDeviceResult(OWNER, VID, body({ task: 'faces', data: { fps: 4, frames: [{ t_ms: 0, boxes: [{ x: 0.9, y: 0, w: 0.5, h: 0.2, score: 1 }] }] } }), deps)
  assert.equal(outBox.status, 400)
  const outTime = await postDeviceResult(OWNER, VID, body({ data: { cuts_ms: [61_000] } }), deps)
  assert.equal(outTime.status, 400)
  assert.equal(rows.size, 0)
})

test('a second result replaces the first only when its version is newer', async () => {
  const { deps, rows } = fakeDeps()
  assert.equal((await postDeviceResult(OWNER, VID, body({ version: 2, data: { cuts_ms: [5000] } }), deps)).status, 200)
  const older = await postDeviceResult(OWNER, VID, body({ version: 1, data: { cuts_ms: [1000] } }), deps)
  assert.equal(older.status, 409)
  const same = await postDeviceResult(OWNER, VID, body({ version: 2, data: { cuts_ms: [3000] } }), deps)
  assert.equal(same.status, 409)
  assert.deepEqual(rows.get(`${VID}:cuts`)?.data, { cuts_ms: [5000] })
  assert.equal((await postDeviceResult(OWNER, VID, body({ version: 3, data: { cuts_ms: [7000] } }), deps)).status, 200)
  assert.deepEqual(rows.get(`${VID}:cuts`), { version: 3, data: { cuts_ms: [7000] } })
})

test('rate limit: past the limit a user gets 429 until the window passes', async () => {
  let now = 1_000_000
  const limits = new Limits()
  const { deps } = fakeDeps({ allow: who => limits.allow('results', who, { max: 3, windowMs: 60_000 }, 1, now) })
  for (let i = 1; i <= 3; i++) assert.equal((await postDeviceResult(OWNER, VID, body({ version: i }), deps)).status, 200)
  assert.equal((await postDeviceResult(OWNER, VID, body({ version: 9 }), deps)).status, 429)
  // (another user has their own count)
  assert.equal((await postDeviceResult(OTHER, VID, body({ version: 9 }), deps)).status, 404)
  now += 61_000
  assert.equal((await postDeviceResult(OWNER, VID, body({ version: 9 }), deps)).status, 200)
})

test('size cap: a body over the limit is refused before it is read', async () => {
  const { deps } = fakeDeps()
  const big = body({ data: { cuts_ms: [1000], pad: 'x'.repeat(8 * 1024 * 1024) } })
  assert.equal((await postDeviceResult(OWNER, VID, big, deps)).status, 413)
  assert.equal((await postDeviceResult(OWNER, VID, '{not json', deps)).status, 400)
})

test('switch unset (today): nothing is stored, the endpoint answers 409 task off', async () => {
  for (const env of [{}, { DEVICE_TASKS: '' }, { DEVICE_TASKS: 'faces:0' }, { DEVICE_TASKS: 'sound:100' }]) {
    const { deps, rows, after } = fakeDeps({ env })
    const r = await postDeviceResult(OWNER, VID, body(), deps)
    assert.equal(r.status, 409)
    assert.equal(rows.size, 0)
    assert.equal(after.length, 0)
  }
})

test('a video whose length is not known yet: 409, try later', async () => {
  const { deps, rows } = fakeDeps({ durationMs: null })
  assert.equal((await postDeviceResult(OWNER, VID, body(), deps)).status, 409)
  assert.equal(rows.size, 0)
})

// ── The SQL, against Postgres (a throwaway local database):
//   DATABASE_URL=postgresql://postgres@localhost:55432/dev015 DB_SSL=off npx tsx --test src/server/services/deviceResults.test.ts
const HAS_DB = !!process.env.DATABASE_URL
const dbOpts = { skip: HAS_DB ? false : 'DATABASE_URL not set' }
let sql: typeof import('@/lib/db').default
const made: string[] = []
before(async () => { if (HAS_DB) sql = (await import('@/lib/db')).default })
after(async () => {
  if (!HAS_DB) return
  if (made.length) await sql`DELETE FROM users WHERE id = ANY(${made})`
  await sql.end({ timeout: 2 })
})

test('Postgres: the table is made, a newer version replaces, an older one does not', dbOpts, async () => {
  const { ensureDeviceResultsSchema } = await import('./deviceResultsSchema')
  const { storeDeviceResult } = await import('./deviceResults')
  await ensureDeviceResultsSchema()
  const [u] = await sql<{ id: string }[]>`INSERT INTO users (email) VALUES ('dr-test@example.test') RETURNING id`
  made.push(u.id)
  const [v] = await sql<{ id: string }[]>`INSERT INTO videos (user_id, source_type, duration_ms) VALUES (${u.id}, 'upload', 60000) RETURNING id`
  assert.equal(await storeDeviceResult(v.id, 'cuts', 2, { cuts_ms: [1] }), true)
  assert.equal(await storeDeviceResult(v.id, 'cuts', 1, { cuts_ms: [2] }), false)
  assert.equal(await storeDeviceResult(v.id, 'cuts', 2, { cuts_ms: [3] }), false)
  assert.equal(await storeDeviceResult(v.id, 'cuts', 5, { cuts_ms: [4] }), true)
  const rows = await sql<{ version: number; data: unknown }[]>`SELECT version, data FROM device_results WHERE video_id = ${v.id}`
  assert.deepEqual(rows.map(r => ({ ...r })), [{ version: 5, data: { cuts_ms: [4] } }])
})
