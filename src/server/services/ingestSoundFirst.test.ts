import { test, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

// Spec 015 T013: ingest/complete with sound first. The database and R2 are stand-ins (a fake pool put on
// `global` before db.ts loads, as db.ts allows for tests; r2.send replaced), so completeUpload runs as it
// does on the site.   npx tsx --test src/server/services/ingestSoundFirst.test.ts

type Q = { text: string; values: unknown[] }
let queries: Q[] = []
let scene = { existing: false, pending: false, soundJobWaiting: false }
const U = '11111111-1111-1111-1111-111111111111'
const PATH = `raw/${U}/1766800000000-abcd1234.mp4`
const EARLY = '00000000-0000-0000-0000-0000000000e1'

function respond(text: string): unknown[] {
  if (/SELECT id FROM videos WHERE storage_path/.test(text)) return scene.existing ? [{ id: EARLY }] : []
  if (/audio_key IS NOT NULL AND file_size IS NULL/.test(text)) return scene.pending ? [{ '?column?': 1 }] : []
  if (/FROM jobs WHERE type = 'transcribe' AND status = 'queued'/.test(text)) return scene.soundJobWaiting ? [{ '?column?': 1 }] : []
  if (/SELECT plan FROM users/.test(text)) return [{ plan: 'creator' }]
  if (/to_regclass/.test(text)) return [{ ok: false }]
  if (/AS used/.test(text)) return [{ used: '0' }]
  if (/INSERT INTO videos/.test(text)) return [{ id: 'new-video' }]
  if (/UPDATE videos SET status/.test(text)) return [{ id: EARLY }]
  return []
}
function fakeSql(strings: TemplateStringsArray | unknown, ...values: unknown[]): unknown {
  if (!Array.isArray(strings) || !('raw' in (strings as object))) return { fragment: strings }
  const text = (strings as string[]).join('$').replace(/\s+/g, ' ')
  queries.push({ text, values })
  return Promise.resolve(respond(text))
}
fakeSql.json = (v: unknown) => v
fakeSql.begin = async (cb: (tx: typeof fakeSql) => unknown) => cb(fakeSql)
fakeSql.unsafe = async () => []

let completeUpload: typeof import('./ingest').completeUpload
before(async () => {
  delete process.env.CREDITS_MODE
  ;(globalThis as { _sql?: unknown })._sql = fakeSql
  const { r2 } = await import('@/lib/r2')
  ;(r2 as unknown as { send: (c: unknown) => Promise<unknown> }).send = async () => ({ ContentLength: 5_000_000 })
  completeUpload = (await import('./ingest')).completeUpload
})
beforeEach(() => { queries = []; scene = { existing: false, pending: false, soundJobWaiting: false }; delete process.env.DEVICE_TASKS })

const jobsInserted = () => queries.filter(q => /INSERT INTO jobs/.test(q.text))
const touchesSound = () => queries.filter(q => /audio_key|sound/.test(q.text))

test('switch off, a new upload: today\'s path exactly (one video made, today\'s job, nothing about sound)', async () => {
  const r = await completeUpload(U, PATH, 60_000, 'Talk')
  assert.equal(r.video_id, 'new-video')
  assert.equal(queries.filter(q => /INSERT INTO videos/.test(q.text)).length, 1)
  assert.deepEqual(jobsInserted().map(q => q.values[0]), [{ video_id: 'new-video', storage_path: PATH, transcribe_full: false }])
  assert.deepEqual(touchesSound(), [])
})

test('switch off, the same complete asked again (a lost reply): answered with that video, nothing made or queued', async () => {
  scene.existing = true
  const r = await completeUpload(U, PATH, 60_000, 'Talk')
  assert.deepEqual(r, { video_id: EARLY })
  assert.equal(queries.filter(q => /INSERT|UPDATE/.test(q.text)).length, 0)
})

test('sound first, its transcribe (with audio_key) still waiting: the row is finished, no second transcribe', async () => {
  process.env.DEVICE_TASKS = 'sound:100'
  Object.assign(scene, { existing: true, pending: true, soundJobWaiting: true })
  const r = await completeUpload(U, PATH, 60_000, 'Talk')
  assert.equal(r.video_id, EARLY)
  assert.equal(queries.filter(q => /INSERT INTO videos/.test(q.text)).length, 0)
  const upd = queries.find(q => /UPDATE videos SET status/.test(q.text))
  assert.ok(upd, 'the early row is finished')
  assert.ok(upd!.values.includes(5_000_000), 'with the file\'s real size')
  assert.deepEqual(jobsInserted(), [])
})

test('sound first, its transcribe already ran (the video wasn\'t there yet): the upload job is queued, with audio_key', async () => {
  process.env.DEVICE_TASKS = 'sound:100'
  Object.assign(scene, { existing: true, pending: true, soundJobWaiting: false })
  const r = await completeUpload(U, PATH, 60_000, 'Talk')
  assert.equal(r.video_id, EARLY)
  assert.deepEqual(jobsInserted().map(q => q.values[0]), [{ video_id: EARLY, storage_path: PATH, transcribe_full: false, audio_key: `raw/${U}/1766800000000-abcd1234.sound.m4a` }])
})

test('a sound-first row is finished even after the switch was turned off mid-upload (never left half made)', async () => {
  Object.assign(scene, { existing: true, pending: true, soundJobWaiting: true })
  const r = await completeUpload(U, PATH, 60_000, 'Talk')
  assert.equal(r.video_id, EARLY)
  assert.ok(queries.some(q => /UPDATE videos SET status/.test(q.text)))
})
