/**
 * Spec 015 T065: the same file uploaded again by the same account reuses its reading (transcript);
 * another account never does. Against a throwaway Postgres:
 *   DATABASE_URL=postgresql://postgres@localhost:55432/dev015 DB_SSL=off npx tsx --test src/server/services/fingerprintReuse.test.ts
 */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

const HAS_DB = !!process.env.DATABASE_URL
const opts = { skip: HAS_DB ? false : 'DATABASE_URL not set' }
let sql: typeof import('@/lib/db').default
let reuse: typeof import('./fingerprintReuse').reuseTranscriptByFingerprint
const users: string[] = []

before(async () => {
  if (!HAS_DB) return
  sql = (await import('@/lib/db')).default
  reuse = (await import('./fingerprintReuse')).reuseTranscriptByFingerprint
  await (await import('./deviceResultsSchema')).ensureDeviceResultsSchema()
})
after(async () => {
  if (!HAS_DB) return
  if (users.length) await sql`DELETE FROM users WHERE id = ANY(${users})`
  await sql.end({ timeout: 2 })
})

const fp = (hash = 'b'.repeat(64)) => ({ hash, size: 123_456, duration_ms: 60_000 })
async function user() {
  const [u] = await sql<{ id: string }[]>`INSERT INTO users (email) VALUES (${`fp-${Date.now()}-${Math.random()}@example.test`}) RETURNING id`
  users.push(u.id)
  return u.id
}
async function video(userId: string) {
  const [v] = await sql<{ id: string }[]>`INSERT INTO videos (user_id, source_type, duration_ms) VALUES (${userId}, 'upload', 60000) RETURNING id`
  return v.id
}
/** An earlier upload of the file: its fingerprint stored and a whole-video reading with words */
async function readVideo(userId: string, hash: string) {
  const v = await video(userId)
  await sql`INSERT INTO device_results (video_id, task, version, data) VALUES (${v}, 'fingerprint', 1, ${sql.json(fp(hash))})`
  const [t] = await sql<{ id: string }[]>`INSERT INTO transcripts (video_id, language, whole_video) VALUES (${v}, 'te', true) RETURNING id`
  await sql`INSERT INTO transcript_words (transcript_id, word, word_roman, start_ms, end_ms, speaker_id, confidence) VALUES
    (${t.id}, 'నమస్తే', 'namaste', 0, 500, 's1', 0.9), (${t.id}, 'అందరికీ', 'andariki', 520, 1100, 's1', 0.8)`
  return v
}
const words = (videoId: string) => sql<{ word: string; start_ms: number; whole_video: boolean; language: string }[]>`
  SELECT w.word, w.start_ms, t.whole_video, t.language FROM transcripts t JOIN transcript_words w ON w.transcript_id = t.id
  WHERE t.video_id = ${videoId} ORDER BY w.start_ms`

test('same file, same account → its reading is reused', opts, async () => {
  const u = await user()
  const hash = 'c'.repeat(64)
  const first = await readVideo(u, hash)
  const again = await video(u)
  const r = await reuse(u, again, fp(hash))
  assert.equal(r, first)
  const got = await words(again)
  assert.deepEqual(got.map(w => [w.word, w.start_ms, w.whole_video, w.language]), [['నమస్తే', 0, true, 'te'], ['అందరికీ', 520, true, 'te']])
})

test('same file, another account → not reused', opts, async () => {
  const hash = 'd'.repeat(64)
  await readVideo(await user(), hash)
  const other = await user()
  const v = await video(other)
  assert.equal(await reuse(other, v, fp(hash)), null)
  assert.equal((await words(v)).length, 0)
})

test('another file (a changed byte → another hash) or another size → not reused', opts, async () => {
  const u = await user()
  await readVideo(u, 'e'.repeat(64))
  const v = await video(u)
  assert.equal(await reuse(u, v, fp('f'.repeat(64))), null)
  assert.equal(await reuse(u, v, { ...fp('e'.repeat(64)), size: 999 }), null)
  assert.equal((await words(v)).length, 0)
})

test('a video that already has a reading keeps it', opts, async () => {
  const u = await user()
  const hash = '1'.repeat(64)
  await readVideo(u, hash)
  const v = await video(u)
  await sql`INSERT INTO transcripts (video_id, language, whole_video) VALUES (${v}, 'hi', false)`
  assert.equal(await reuse(u, v, fp(hash)), null)
})

test('an earlier upload never read in full → nothing to reuse', opts, async () => {
  const u = await user()
  const hash = '2'.repeat(64)
  const first = await video(u)
  await sql`INSERT INTO device_results (video_id, task, version, data) VALUES (${first}, 'fingerprint', 1, ${sql.json(fp(hash))})`
  await sql`INSERT INTO transcripts (video_id, language, whole_video) VALUES (${first}, 'te', false)`
  const v = await video(u)
  assert.equal(await reuse(u, v, fp(hash)), null)
})

test('through the endpoint: a fingerprint POSTed by the owner (switch on) is stored and the reading reused', opts, async () => {
  const { postDeviceResult } = await import('./deviceResults')
  const u = await user()
  const hash = '3'.repeat(64)
  await readVideo(u, hash)
  const again = await video(u)
  const was = process.env.DEVICE_TASKS
  process.env.DEVICE_TASKS = 'fingerprint:100'
  try {
    const r = await postDeviceResult(u, again, JSON.stringify({ task: 'fingerprint', version: 1, data: fp(hash) }))
    assert.equal(r.status, 200)
    assert.equal((await words(again)).length, 2)
    // switch off: nothing stored, nothing reused
    delete process.env.DEVICE_TASKS
    const later = await video(u)
    assert.equal((await postDeviceResult(u, later, JSON.stringify({ task: 'fingerprint', version: 1, data: fp(hash) }))).status, 409)
    assert.equal((await words(later)).length, 0)
  } finally {
    if (was === undefined) delete process.env.DEVICE_TASKS; else process.env.DEVICE_TASKS = was
  }
})
