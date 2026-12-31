import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import sql from '@/lib/db'
import { getLookRead, startLookRead } from './look'
import { saveClip } from './clips'
import { cleanLook } from '@/lib/shared/look'

// Needs a throwaway database (DATABASE_URL); makes the few tables it uses when they are missing
let user = '', other = '', clip = ''
before(async () => {
  assert.match(process.env.DATABASE_URL ?? '', /127\.0\.0\.1|localhost/, 'only ever a local database')
  await sql`ALTER TABLE clips DROP COLUMN IF EXISTS look, DROP COLUMN IF EXISTS look_read`
  const mk = async (e: string) => (await sql<{ id: string }[]>`INSERT INTO users (id, email) VALUES (${crypto.randomUUID()}, ${e}) RETURNING id`)[0].id
  user = await mk('look-a@example.test'); other = await mk('look-b@example.test')
  const [v] = await sql<{ id: string }[]>`INSERT INTO videos (user_id, storage_path, status, duration_ms) VALUES (${user}, 'v.mp4', 'ready', 60000) RETURNING id`
  ;[{ id: clip }] = await sql<{ id: string }[]>`INSERT INTO clips (video_id, start_ms, end_ms) VALUES (${v.id}, 1000, 31000) RETURNING id`
})
after(async () => { await sql.end() })
const body = (look?: unknown) => ({ segments: [], captionStyle: {}, textOverlays: [], audioTracks: [], transitions: [], filters: { brightness: 100, contrast: 100, saturation: 100 }, overlays: [], ...(look !== undefined ? { look } : {}) }) as never
const LOOK = { enhance: null, grade: { look: 'cinema', strength: 60 }, parts: [] }

test('switched off, or the worker not ready: nothing is queued or saved, and nothing breaks', async () => {
  delete process.env.VIDEO_ENHANCE; delete process.env.COLOUR_GRADE
  assert.equal((await startLookRead(user, clip, {})).status, 'unavailable')
  await saveClip(user, clip, body(LOOK))
  process.env.VIDEO_ENHANCE = process.env.COLOUR_GRADE = 'on'
  assert.equal((await startLookRead(user, clip, {})).status, 'unavailable', 'no column yet')
  await saveClip(user, clip, body(LOOK))
  await sql`ALTER TABLE clips ADD COLUMN look jsonb, ADD COLUMN look_read jsonb`
  delete process.env.COLOUR_GRADE; delete process.env.VIDEO_ENHANCE
  await saveClip(user, clip, body(LOOK))
  assert.equal((await sql`SELECT look FROM clips WHERE id = ${clip}`)[0].look, null)
  process.env.VIDEO_ENHANCE = process.env.COLOUR_GRADE = 'on'
})

test('a look is saved clean, kept by an editor that does not send one, and taken off', async () => {
  await saveClip(user, clip, body({ ...LOOK, junk: 1 }))
  const now = async () => (await sql`SELECT look FROM clips WHERE id = ${clip}`)[0].look
  assert.deepEqual(await now(), LOOK)
  await saveClip(user, clip, body()); assert.deepEqual(await now(), LOOK)
  await saveClip(user, clip, body(null)); assert.equal(await now(), null)
})

test('two presses at once make one job; a failure says so and can be tried again; another person cannot', async () => {
  const jobs = async () => Number((await sql`SELECT count(*) n FROM jobs WHERE type = 'read_look' AND payload->>'clip_id' = ${clip}`)[0].n)
  const r = await Promise.all([startLookRead(user, clip, {}), startLookRead(user, clip, {}), startLookRead(user, clip, {})])
  assert.ok(r.every(x => x.status === 'queued')); assert.equal(await jobs(), 1)
  await sql`UPDATE jobs SET status = 'failed', error = 'exit 1' WHERE type = 'read_look'`
  const f = await getLookRead(user, clip)
  assert.equal(f.status, 'failed'); assert.ok(f.error && !/exit/.test(f.error))
  assert.equal((await startLookRead(user, clip, { start_ms: 5, end_ms: 9_999_999 })).status, 'queued'); assert.equal(await jobs(), 2)
  const [j] = await sql`SELECT payload FROM jobs WHERE type = 'read_look' AND status = 'queued'`
  assert.equal(j.payload.end_ms - j.payload.start_ms, 6 * 60_000)
  await assert.rejects(startLookRead(other, clip, {}), { status: 403 })
})

test('one switch off: a save by an editor that never got the other tool\'s choice keeps it, versions and parts too', async () => {
  const enhance = { steps: ['light'], anyway: [], strength: 'normal' }, grade = { look: 'cinema', strength: 60 }
  const now = async () => cleanLook((await sql`SELECT look FROM clips WHERE id = ${clip}`)[0].look)
  const both = cleanLook({ enhance, grade, parts: [{ a: 1000, b: 5000, enhance: null, grade: { look: 'bw_punch', strength: 80 } }],
    trail: { enhance: { at: 1, made: [{ name: 'Brighter', all: enhance, parts: [] }] }, grade: { at: 1, made: [{ name: 'Cinematic', all: grade, parts: [] }] } } })!
  assert.ok(both.enhance && both.grade && both.trail?.enhance && both.trail.grade && both.parts[0].grade)
  await saveClip(user, clip, body(both)); assert.deepEqual(await now(), both)
  delete process.env.VIDEO_ENHANCE
  // colour taken off by an editor that has only colour: the enhancement is untouched
  await saveClip(user, clip, body(null))
  const e = (await now())!
  assert.deepEqual(e.enhance, both.enhance); assert.deepEqual(e.trail, { enhance: both.trail.enhance }); assert.equal(e.grade, null)
  assert.deepEqual(e.parts, [{ a: 1000, b: 5000, enhance: null }])
  // …and nothing it sends for the tool that is off counts
  await saveClip(user, clip, body({ enhance: null, grade, parts: [{ a: 1000, b: 5000, grade: null }] }))
  assert.deepEqual((await now())!.enhance, both.enhance); assert.deepEqual((await now())!.grade, both.grade)
  assert.deepEqual((await now())!.parts, [{ a: 1000, b: 5000, enhance: null, grade: null }])
  process.env.VIDEO_ENHANCE = 'on'; delete process.env.COLOUR_GRADE
  await saveClip(user, clip, body(null))
  assert.equal((await now())!.enhance, null); assert.deepEqual((await now())!.grade, both.grade)
  // both on again: what the editor sends is the whole of it
  process.env.COLOUR_GRADE = 'on'
  await saveClip(user, clip, body(null)); assert.equal(await now(), null)
})
