import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

// Clean sound on the server. Real Postgres (a throwaway one):
//   DATABASE_URL=postgresql://postgres@localhost:5433/shortcut_local npx tsx --test src/server/services/cleanSound.test.ts
const HAS_DB = !!process.env.DATABASE_URL
const opts = { skip: HAS_DB ? false : 'DATABASE_URL not set' }
let sql: typeof import('@/lib/db').default
let s: typeof import('./cleanSound')
const users: string[] = []

async function clipOf(user?: string) {
  const userId = user ?? (await sql<{ id: string }[]>`INSERT INTO users (email) VALUES (${`cs-${Math.random()}@example.test`}) RETURNING id`)[0].id
  if (!user) users.push(userId)
  const [v] = await sql<{ id: string }[]>`INSERT INTO videos (user_id, source_type, storage_path, duration_ms) VALUES (${userId}, 'upload', 'raw/t.mp4', 600000) RETURNING id`
  const [c] = await sql<{ id: string }[]>`INSERT INTO clips (video_id, start_ms, end_ms) VALUES (${v.id}, 5000, 65000) RETURNING id`
  return { userId, clipId: c.id }
}
const jobs = (clipId: string) => sql<{ payload: Record<string, unknown>; status: string }[]>`SELECT payload, status FROM jobs WHERE type = 'clean_sound' AND payload->>'clip_id' = ${clipId}`
/** The worker's end of it */
const finish = (clipId: string) => sql`UPDATE clips SET clean_sound = jsonb_build_object('run', (clean_sound->'run') || '{"status":"done","changed":true}', 'sound',
  ${sql.json({ id: 'r', key: `clips/${clipId}/clean/r.m4a`, on: true, start_ms: 0, end_ms: 75000, strength: 'normal', voice_only: false, said: ['Removed background noise'], before: { lufs: -20 }, after: { lufs: -14 } })}::jsonb) WHERE id = ${clipId}`

before(async () => {
  if (!HAS_DB) return
  for (const [k, v] of Object.entries({ SOUND_ENHANCE: 'on', R2_ENDPOINT: 'http://127.0.0.1:1', R2_ACCESS_KEY_ID: 'x', R2_SECRET_ACCESS_KEY: 'x' })) process.env[k] ??= v
  sql = (await import('@/lib/db')).default
  s = await import('./cleanSound')
  await sql`ALTER TABLE clips ADD COLUMN IF NOT EXISTS clean_sound JSONB`
})
after(async () => {
  if (!HAS_DB) return
  await sql`DELETE FROM jobs WHERE payload->>'user_id' = ANY(${users})`
  await sql`DELETE FROM users WHERE id = ANY(${users})`
  await sql.end({ timeout: 2 })
})

test('two presses at once queue one job', opts, async () => {
  const { userId, clipId } = await clipOf()
  await Promise.all(Array.from({ length: 8 }, () => s.startCleanSound(userId, clipId, {})))
  await s.startCleanSound(userId, clipId, {})
  const j = await jobs(clipId)
  assert.equal(j.length, 1)
  assert.deepEqual([j[0].payload.start_ms, j[0].payload.end_ms, j[0].payload.strength, j[0].payload.voice_only], [5000, 65000, 'normal', false])
})

test("someone else's clip is refused, and with the switch off there is nothing", opts, async () => {
  const mine = await clipOf(), theirs = await clipOf()
  await assert.rejects(s.startCleanSound(mine.userId, theirs.clipId, {}), /Forbidden/)
  await assert.rejects(s.getCleanSound(mine.userId, theirs.clipId), /Forbidden/)
  await assert.rejects(s.setCleanedSound(mine.userId, theirs.clipId, false), /Forbidden/)
  await assert.rejects(s.stopCleanSound(mine.userId, theirs.clipId), /Forbidden/)
  process.env.SOUND_ENHANCE = ''
  try { await assert.rejects(s.startCleanSound(mine.userId, mine.clipId, {}), /Not found/) } finally { process.env.SOUND_ENHANCE = 'on' }
})

test('Undo turns the cleaned sound off and on again; pressing again keeps it playing meanwhile', opts, async () => {
  const { userId, clipId } = await clipOf()
  await s.startCleanSound(userId, clipId, {}); await finish(clipId)
  assert.equal((await s.getCleanSound(userId, clipId)).sound?.on, true)
  assert.equal((await s.setCleanedSound(userId, clipId, false)).sound?.on, false)
  assert.equal((await s.setCleanedSound(userId, clipId, true)).sound?.on, true)
  const again = await s.startCleanSound(userId, clipId, { strength: 'strong', voice_only: true })
  assert.deepEqual([again.run?.status, again.run?.strength, again.run?.voice_only, again.sound?.on], ['queued', 'strong', true, true])
})

test('Stop forgets the press and its waiting job, and the next press starts anew', opts, async () => {
  const { userId, clipId } = await clipOf()
  await s.startCleanSound(userId, clipId, {})
  assert.equal((await s.stopCleanSound(userId, clipId)).run, null)
  assert.equal((await jobs(clipId)).length, 0)
  assert.equal((await s.startCleanSound(userId, clipId, {})).run?.status, 'queued')
})

test('a job that died, or one never heard from, is told in plain words and can be pressed again', opts, async () => {
  const { userId, clipId } = await clipOf()
  await s.startCleanSound(userId, clipId, {})
  await sql`UPDATE jobs SET status = 'failed', error = 'exit 1' WHERE payload->>'clip_id' = ${clipId}`
  const v = await s.getCleanSound(userId, clipId)
  assert.equal(v.run?.status, 'failed'); assert.match(v.run!.error!, /Nothing was changed\. Try again/)
  assert.equal((await s.startCleanSound(userId, clipId, {})).run?.status, 'queued')
  await sql`UPDATE clips SET clean_sound = jsonb_set(clean_sound, '{run,at}', '"2026-01-01T00:00:00Z"') WHERE id = ${clipId}`
  assert.equal((await s.getCleanSound(userId, clipId)).run?.status, 'failed')
})

test('a clip too long, and too many at once, are refused with what to do', opts, async () => {
  const { userId, clipId } = await clipOf()
  await assert.rejects(s.startCleanSound(userId, clipId, { start_ms: 0, end_ms: 500_000 }), /up to 5 minutes\. Trim/)
  for (let i = 0; i < 3; i++) await s.startCleanSound(userId, (await clipOf(userId)).clipId, {})
  await assert.rejects(s.startCleanSound(userId, clipId, {}), /Try again when one is done/)
})
