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
const NOISE = { steps: ['noise'], strength: 'normal' }
/** The worker's end of it (its own tests: chai-cut-backend jobs/clean_sound.test.ts): the version made and put on, or nothing changed */
async function finish(clipId: string, changed = true) {
  const [{ state }] = await sql<{ state: import('./cleanSound').State }[]>`SELECT clean_sound AS state FROM clips WHERE id = ${clipId}`
  const r = state.run!, trail = [...(state.trail ?? []).slice(0, state.at ?? 0), r.id]
  const v = { id: r.id, key: `clips/${clipId}/clean/${r.id}.m4a`, on: true, start_ms: 0, end_ms: 75000, strength: r.strength, steps: r.steps, said: [`did ${r.steps.join(' ')}`], before: { lufs: -20 }, after: { lufs: -14 } }
  await sql`UPDATE clips SET clean_sound = clean_sound || ${sql.json({ run: { ...r, status: 'done', changed, said: v.said }, ...(changed ? { sound: v, kept: [...(state.kept ?? []), v], trail, at: trail.length } : {}) } as never)} WHERE id = ${clipId}`
  await sql`UPDATE jobs SET status = 'done' WHERE type = 'clean_sound' AND payload->>'run_id' = ${r.id}`
}
/** A press and the worker's end of it */
async function made(userId: string, clipId: string, steps: string[], strength = 'normal') {
  await s.startCleanSound(userId, clipId, { steps, strength }); await finish(clipId)
  return s.getCleanSound(userId, clipId)
}
/** The file an export of the clip plays (chai-cut-backend lib/cleanSound.ts cleanSpecOf reads the same field) */
const exported = async (clipId: string) => (await sql<{ key: string | null }[]>`SELECT clean_sound->'sound'->>'key' AS key FROM clips WHERE id = ${clipId}`)[0].key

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
  await Promise.all(Array.from({ length: 8 }, () => s.startCleanSound(userId, clipId, NOISE)))
  await s.startCleanSound(userId, clipId, NOISE)
  const j = await jobs(clipId)
  assert.equal(j.length, 1)
  assert.deepEqual([j[0].payload.start_ms, j[0].payload.end_ms, j[0].payload.strength, j[0].payload.steps], [5000, 65000, 'normal', ['noise']])
})

test("someone else's clip is refused, and with the switch off there is nothing", opts, async () => {
  const mine = await clipOf(), theirs = await clipOf()
  await assert.rejects(s.startCleanSound(mine.userId, theirs.clipId, NOISE), /Forbidden/)
  await assert.rejects(s.getCleanSound(mine.userId, theirs.clipId), /Forbidden/)
  await assert.rejects(s.goToCleanSound(mine.userId, theirs.clipId, { at: 0 }), /Forbidden/)
  await assert.rejects(s.measureCleanSound(mine.userId, theirs.clipId), /Forbidden/)
  await assert.rejects(s.stopCleanSound(mine.userId, theirs.clipId), /Forbidden/)
  process.env.SOUND_ENHANCE = ''
  try { await assert.rejects(s.startCleanSound(mine.userId, mine.clipId, NOISE), /Not found/) } finally { process.env.SOUND_ENHANCE = 'on' }
})

test('three changes: back through each, forward again, the original, and an export plays what is heard at each', opts, async () => {
  const { userId, clipId } = await clipOf()
  assert.equal((await made(userId, clipId, ['noise'])).at, 1)
  await made(userId, clipId, ['noise', 'hum']); await made(userId, clipId, ['noise', 'hum', 'level'])
  const heard: (string | null)[] = []
  for (const at of [2, 1, 0, 1, 2, 3, 0]) {
    const v = await s.goToCleanSound(userId, clipId, { at }), again = await s.getCleanSound(userId, clipId)   // (again: the clip opened anew)
    assert.deepEqual([v.at, again.at, again.trail.length], [at, at, 3])
    assert.deepEqual(v.sound?.steps ?? null, [null, ['noise'], ['noise', 'hum'], ['noise', 'hum', 'level']][at])
    const key = await exported(clipId)
    assert.equal(key, v.sound ? `clips/${clipId}/clean/${v.sound.id}.m4a` : null)
    assert.ok(!v.sound || v.sound.url.includes(encodeURI(key!)))
    heard.push(v.sound?.id ?? null)
  }
  assert.deepEqual([heard[0], heard[1], heard[2]], [heard[4], heard[3], heard[6]])
  await assert.rejects(s.goToCleanSound(userId, clipId, { at: 4 }), /not on this clip/)
  await assert.rejects(s.goToCleanSound(userId, clipId, { at: 'x' }), /not on this clip/)
})

test("the editor's own undo names the version: the trail follows, and a made-up one is refused", opts, async () => {
  const { userId, clipId } = await clipOf()
  const one = await made(userId, clipId, ['noise']), two = await made(userId, clipId, ['hum'])
  assert.equal((await s.goToCleanSound(userId, clipId, { id: one.sound!.id })).at, 1)
  assert.equal((await s.goToCleanSound(userId, clipId, { id: null })).at, 0)
  assert.equal((await s.goToCleanSound(userId, clipId, { id: two.sound!.id })).at, 2)
  await assert.rejects(s.goToCleanSound(userId, clipId, { id: 'nope' }), /not on this clip/)
})

test('the same steps made before are put on again with no job; the clip made longer needs a new one', opts, async () => {
  const { userId, clipId } = await clipOf()
  const one = await made(userId, clipId, ['noise', 'hum'])
  await made(userId, clipId, ['echo'])
  const back = await s.startCleanSound(userId, clipId, { steps: ['hum', 'noise'], strength: 'normal' })
  assert.deepEqual([back.sound?.id, back.at, back.trail.length, (await jobs(clipId)).length], [one.sound!.id, 3, 3, 2])
  assert.equal(await exported(clipId), `clips/${clipId}/clean/${one.sound!.id}.m4a`)
  assert.equal((await s.startCleanSound(userId, clipId, { steps: ['noise', 'hum'], strength: 'strong' })).run?.status, 'queued')
  await finish(clipId)
  await s.startCleanSound(userId, clipId, { steps: ['noise', 'hum'], strength: 'strong', start_ms: 5000, end_ms: 90_000 })
  assert.equal((await jobs(clipId)).length, 4)
})

test('only steps the cleaner has are asked for, and at least one', opts, async () => {
  const { userId, clipId } = await clipOf()
  await assert.rejects(s.startCleanSound(userId, clipId, { steps: [] }), /at least one/)
  await assert.rejects(s.startCleanSound(userId, clipId, { steps: ['rm -rf'] }), /at least one/)
  await s.startCleanSound(userId, clipId, { steps: ['level', 'x', 'noise'], strength: 'loudest' })
  assert.deepEqual([(await jobs(clipId))[0].payload.steps, (await jobs(clipId))[0].payload.strength], [['noise', 'level'], 'normal'])
})

test('the clip is listened to once for the same cut, whoever asks again; a press can work meanwhile', opts, async () => {
  const { userId, clipId } = await clipOf()
  await Promise.all(Array.from({ length: 5 }, () => s.measureCleanSound(userId, clipId)))
  assert.equal((await s.getCleanSound(userId, clipId)).measure?.status, 'queued')
  assert.equal((await jobs(clipId)).length, 1)
  await sql`UPDATE clips SET clean_sound = jsonb_set(clean_sound, '{measure}', (clean_sound->'measure') || '{"status": "done", "strength": "normal", "nothing": "", "steps": [{"id": "noise", "suggested": true, "why": "There is loud noise behind the voice."}]}') WHERE id = ${clipId}`
  const v = await s.measureCleanSound(userId, clipId, { start_ms: 5500, end_ms: 65_000 })
  assert.deepEqual([v.measure?.status, v.measure?.steps[0].why, (await jobs(clipId)).length], ['done', 'There is loud noise behind the voice.', 1])
  await s.startCleanSound(userId, clipId, NOISE)
  assert.deepEqual([(await s.getCleanSound(userId, clipId)).measure?.status, (await jobs(clipId)).length], ['done', 2])
  assert.equal((await s.measureCleanSound(userId, clipId, { start_ms: 5000, end_ms: 40_000 })).measure?.status, 'queued')
})

test('Stop forgets the press and its waiting job, and the next press starts anew', opts, async () => {
  const { userId, clipId } = await clipOf()
  await s.startCleanSound(userId, clipId, NOISE)
  assert.equal((await s.stopCleanSound(userId, clipId)).run, null)
  assert.equal((await jobs(clipId)).length, 0)
  assert.equal((await s.startCleanSound(userId, clipId, NOISE)).run?.status, 'queued')
})

test('a job that died, or one never heard from, is told in plain words and can be pressed again', opts, async () => {
  const { userId, clipId } = await clipOf()
  await s.startCleanSound(userId, clipId, NOISE)
  await sql`UPDATE jobs SET status = 'failed', error = 'exit 1' WHERE payload->>'clip_id' = ${clipId}`
  const v = await s.getCleanSound(userId, clipId)
  assert.equal(v.run?.status, 'failed'); assert.match(v.run!.error!, /Nothing was changed\. Try again/)
  assert.equal((await s.startCleanSound(userId, clipId, NOISE)).run?.status, 'queued')
  await sql`UPDATE clips SET clean_sound = jsonb_set(clean_sound, '{run,at}', '"2026-01-01T00:00:00Z"') WHERE id = ${clipId}`
  assert.equal((await s.getCleanSound(userId, clipId)).run?.status, 'failed')
})

test('a clip too long, and too many at once, are refused with what to do', opts, async () => {
  const { userId, clipId } = await clipOf()
  await assert.rejects(s.startCleanSound(userId, clipId, { ...NOISE, start_ms: 0, end_ms: 500_000 }), /up to 5 minutes\. Trim/)
  for (let i = 0; i < 3; i++) await s.startCleanSound(userId, (await clipOf(userId)).clipId, NOISE)
  await assert.rejects(s.startCleanSound(userId, clipId, NOISE), /Try again when one is done/)
})
