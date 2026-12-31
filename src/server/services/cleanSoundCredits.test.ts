import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

// Clean sound's credits: one charge a press that makes a sound, kept on undo, given back when nothing is made. The price itself is
// lib/credits.ts CLEAN_SOUND_CREDITS (0 until it is decided); here a press costs 2. Real Postgres (a throwaway one):
//   DATABASE_URL=postgresql://postgres@localhost:5433/shortcut_local npx tsx --test src/server/services/cleanSoundCredits.test.ts
const HAS_DB = !!process.env.DATABASE_URL
const opts = { skip: HAS_DB ? false : 'DATABASE_URL not set' }
const PRICE = 2, PRESS = { steps: ['noise'], strength: 'normal', pay: PRICE }
let sql: typeof import('@/lib/db').default
let s: typeof import('./cleanSound')
let credits: typeof import('./credits')
const users: string[] = []

async function setup(have = 10) {
  const [u] = await sql<{ id: string }[]>`INSERT INTO users (email, plan) VALUES (${`csc-${Math.random()}@example.test`}, 'starter') RETURNING id`
  users.push(u.id)
  if (have) await credits.grant(u.id, { kind: 'plan', amount: have, expiresAt: new Date(Date.now() + 30 * 86_400_000), sourceRef: `cs:${u.id}` })
  const [v] = await sql<{ id: string }[]>`INSERT INTO videos (user_id, source_type, storage_path, duration_ms) VALUES (${u.id}, 'upload', 'raw/t.mp4', 600000) RETURNING id`
  const [c] = await sql<{ id: string }[]>`INSERT INTO clips (video_id, start_ms, end_ms) VALUES (${v.id}, 5000, 65000) RETURNING id`
  return { userId: u.id, clipId: c.id }
}
/** As the page reads it: jobs that ended are settled first (api/credits) */
const bal = async (userId: string) => { await credits.sweep(userId); return (await credits.balance(userId)).balance }
const press = (u: { userId: string; clipId: string }, body: object = PRESS) => s.startCleanSound(u.userId, u.clipId, body, PRICE)
const jobs = async (clipId: string) => (await sql`SELECT 1 FROM jobs WHERE type = 'clean_sound' AND payload->>'clip_id' = ${clipId}`).length
/** The worker's end: a version made ('made'), nothing changed ('same'), or a failure ('failed') */
async function end(clipId: string, how: 'made' | 'same' | 'failed') {
  const [{ state }] = await sql<{ state: import('./cleanSound').State }[]>`SELECT clean_sound AS state FROM clips WHERE id = ${clipId}`
  const r = state.run!, v = { id: r.id, key: `clips/${clipId}/clean/${r.id}.m4a`, on: true, start_ms: 0, end_ms: 75000, strength: r.strength, steps: r.steps, said: ['x'] }
  const patch = { run: { ...r, status: how === 'failed' ? 'failed' : 'done', changed: how === 'made' }, ...(how === 'made' ? { sound: v, kept: [...(state.kept ?? []), v], trail: [...(state.trail ?? []), r.id], at: (state.at ?? 0) + 1 } : {}) }
  await sql`UPDATE clips SET clean_sound = clean_sound || ${sql.json(patch as never)} WHERE id = ${clipId}`
  await sql`UPDATE jobs SET status = ${how === 'failed' ? 'failed' : 'done'} WHERE payload->>'run_id' = ${r.id}`
}

before(async () => {
  if (!HAS_DB) return
  Object.assign(process.env, { CREDITS_MODE: 'on', CREDITS_FREE_SIGNUP: '0', SOUND_ENHANCE: 'on' })
  for (const [k, v] of Object.entries({ R2_ENDPOINT: 'http://127.0.0.1:1', R2_ACCESS_KEY_ID: 'x', R2_SECRET_ACCESS_KEY: 'x' })) process.env[k] ??= v
  sql = (await import('@/lib/db')).default
  credits = await import('./credits')
  s = await import('./cleanSound')
  await credits.ensureCreditsSchema()
  await sql`ALTER TABLE clips ADD COLUMN IF NOT EXISTS clean_sound JSONB`
})
after(async () => {
  if (!HAS_DB) return
  await sql`DELETE FROM jobs WHERE payload->>'user_id' = ANY(${users})`
  await sql`DELETE FROM users WHERE id = ANY(${users})`
  await sql.end({ timeout: 2 })
})

test('a double press is charged once; undo, forward and the same steps again give nothing back and take nothing', opts, async () => {
  const u = await setup()
  await Promise.all(Array.from({ length: 6 }, () => press(u)))
  assert.deepEqual([await bal(u.userId), await jobs(u.clipId)], [8, 1])
  await end(u.clipId, 'made')
  assert.equal(await bal(u.userId), 8)
  await s.goToCleanSound(u.userId, u.clipId, { at: 0 })
  assert.equal(await bal(u.userId), 8)
  await s.goToCleanSound(u.userId, u.clipId, { at: 1 }); await s.goToCleanSound(u.userId, u.clipId, { at: 0 })
  assert.equal((await press(u)).at, 1)
  assert.deepEqual([await bal(u.userId), await jobs(u.clipId)], [8, 1])
  const [h] = await sql`SELECT status, note FROM credit_holds WHERE user_id = ${u.userId}`
  assert.deepEqual([h.status, h.note], ['settled', 'Remove noise'])
})

test('a job that failed, one that changed nothing, and one that was stopped give the credits back, once', opts, async () => {
  for (const how of ['failed', 'same'] as const) {
    const u = await setup()
    await press(u)
    assert.equal(await bal(u.userId), 8)
    await end(u.clipId, how)
    assert.deepEqual([await bal(u.userId), await bal(u.userId)], [10, 10], how)
  }
  const u = await setup()
  await press(u); await s.stopCleanSound(u.userId, u.clipId); await s.stopCleanSound(u.userId, u.clipId)
  assert.equal(await bal(u.userId), 10)
  // stopped while the worker was at it: the job ends as done, with nothing kept
  await press(u)
  await sql`UPDATE jobs SET status = 'processing' WHERE payload->>'clip_id' = ${u.clipId}`
  await s.stopCleanSound(u.userId, u.clipId)
  await sql`UPDATE jobs SET status = 'done' WHERE payload->>'clip_id' = ${u.clipId}`
  assert.equal(await bal(u.userId), 10)
  // stopped too late: it was made, so it is paid for
  await press(u); await end(u.clipId, 'made'); await s.stopCleanSound(u.userId, u.clipId)
  assert.equal(await bal(u.userId), 8)
})

test('too few credits: nothing is queued and nothing is taken', opts, async () => {
  const u = await setup(1)
  await assert.rejects(press(u), (e: { status?: number }) => e.status === 402)
  assert.deepEqual([await bal(u.userId), await jobs(u.clipId), (await s.getCleanSound(u.userId, u.clipId)).run], [1, 0, null])
})

test('the price is said before the press: a press that did not show it is refused. Listening is free, and so is a price of 0', opts, async () => {
  const u = await setup()
  await assert.rejects(press(u, { ...PRESS, pay: undefined }), /costs 2 credits/)
  await assert.rejects(press(u, { ...PRESS, pay: 1 }), /costs 2 credits/)
  assert.equal((await s.cleanSoundView(u.clipId, null, PRICE)).price, PRICE)
  assert.equal((await s.cleanSoundView(u.clipId, null, 0)).price, null)
  await s.measureCleanSound(u.userId, u.clipId)
  assert.equal(await bal(u.userId), 10)
  await s.startCleanSound(u.userId, u.clipId, { steps: ['noise'] }, 0)
  assert.equal(await bal(u.userId), 10)
  assert.equal((await sql`SELECT 1 FROM credit_holds WHERE user_id = ${u.userId}`).length, 0)
})
