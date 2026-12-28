import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

// "Use template" (spec 014): a reel uploaded, read once, paid once, kept as a template. Real Postgres (local):
//   DB_SSL=off DATABASE_URL=postgresql://postgres:local@127.0.0.1:5433/shortcut_local npx tsx --test src/server/services/reelTemplates.test.ts
const HAS_DB = !!process.env.DATABASE_URL
const opts = { skip: HAS_DB ? false : 'DATABASE_URL not set' }

let sql: typeof import('@/lib/db').default
let credits: typeof import('./credits')
let reels: typeof import('./reelTemplates')
const users: string[] = []

/** Storage as a list of files and their sizes */
const store = (files: Record<string, number>) => ({ files, size: async (k: string) => files[k] ?? null, remove: async (k: string) => { delete files[k] } })
async function user(have = 20) {
  const [u] = await sql<{ id: string }[]>`INSERT INTO users (email, plan) VALUES (${`reel-test-${randomUUID()}@example.test`}, 'starter') RETURNING id`
  users.push(u.id)
  if (have > 0) await credits.grant(u.id, { kind: 'plan', amount: have, expiresAt: new Date(Date.now() + 30 * 86_400_000), sourceRef: `reel:${u.id}` })
  return u.id
}
const keyOf = (uid: string) => `template-reels/${uid}/${randomUUID()}.mp4`
const bal = async (uid: string) => (await credits.balance(uid)).balance
const jobs = (id: string) => sql<{ id: string; status: string }[]>`SELECT id, status FROM jobs WHERE type = 'extract_template' AND payload->>'template_id' = ${id}`
const TEMPLATE = {
  v: 1, duration_ms: 4000, aspect: '9:16', fps: 30, kind: 'montage',
  slots: [{ start_ms: 0, end_ms: 2000, layout: 'full', crop: [], speed: 1, transition_in: { type: 'cut', ms: 0 }, score: 1 },
    { start_ms: 2000, end_ms: 4000, layout: 'full', crop: [], speed: 1, transition_in: { type: 'cut', ms: 0 }, score: 1 }],
  texts: [], captions: { on: false, styles: [], position: 'bottom', score: 1 }, music: { tempo: 120, beats: [], downbeats: [], score: 1 },
  look: { brightness: 0, contrast: 0, saturation: 0, score: 0 },
}
/** What the worker leaves behind */
async function finish(id: string, how: 'ready' | 'failed', template: unknown = TEMPLATE) {
  await sql`UPDATE reel_templates SET status = ${how}, template = ${how === 'ready' ? sql.json(template as never) : null}, error = ${how === 'failed' ? 'This file has no video in it.' : null} WHERE id = ${id}`
  await sql`UPDATE jobs SET status = ${how === 'ready' ? 'done' : 'failed'} WHERE payload->>'template_id' = ${id}`
}
const status = (n: number, code?: string) => (e: { status?: number; code?: string }) => e.status === n && (!code || e.code === code)

before(async () => {
  process.env.REEL_TEMPLATES = 'on'
  if (!HAS_DB) return
  assert.match(process.env.DATABASE_URL!, /127\.0\.0\.1|localhost/, 'only on a local database')
  process.env.CREDITS_MODE = 'on'; process.env.CREDITS_FREE_SIGNUP = '0'
  sql = (await import('@/lib/db')).default; credits = await import('./credits'); reels = await import('./reelTemplates')
  await credits.ensureCreditsSchema()
})
after(async () => {
  if (!HAS_DB) return
  await sql`DELETE FROM jobs WHERE payload->>'user_id' = ANY(${users})`
  for (const t of ['credit_ledger', 'credit_holds', 'credit_grants']) await sql`DELETE FROM ${sql(t)} WHERE user_id = ANY(${users})`
  await sql`DELETE FROM users WHERE id = ANY(${users})`; await sql.end()
})

test('a reel is read once and paid once, however often and however quickly it is started', opts, async () => {
  const u = await user(), key = keyOf(u), s = store({ [key]: 5_000_000 })
  const ids = (await Promise.all([1, 2, 3].map(() => reels.startReel(u, { key, pay: true }, s)))).map(r => r.id)
  ids.push((await reels.startReel(u, { key, pay: true }, s)).id)
  assert.equal(new Set(ids).size, 1); assert.equal((await jobs(ids[0])).length, 1); assert.equal(await bal(u), 15)
})
test('it asks before taking credits, and queues nothing until the answer', opts, async () => {
  const u = await user(), key = keyOf(u)
  await assert.rejects(reels.startReel(u, { key }, store({ [key]: 5 })), (e: { credits?: number }) => status(402, 'reel_cost')(e as never) && e.credits === 5)
  assert.equal((await reels.listReels(u)).length, 0); assert.equal(await bal(u), 20)
})
test('too few credits: nothing queued, nothing taken, and it says how many are needed', opts, async () => {
  const u = await user(3), key = keyOf(u)
  await assert.rejects(reels.startReel(u, { key, pay: true }, store({ [key]: 5 })), (e: { status?: number; needed?: number; balance?: number }) => e.status === 402 && e.needed === 5 && e.balance === 3)
  assert.equal((await reels.listReels(u)).length, 0); assert.equal(await bal(u), 3)
})
test('only your own upload, that is really there and not too big', opts, async () => {
  const u = await user(), other = await user(), key = keyOf(u), big = keyOf(u), s = store({ [big]: 200 * 1024 * 1024 + 1, [keyOf(other)]: 5 })
  await assert.rejects(reels.startReel(u, { key: keyOf(other), pay: true }, s), status(403))
  await assert.rejects(reels.startReel(u, { key: `template-reels/${u}/../${other}/x.mp4`, pay: true }, s), status(403))
  await assert.rejects(reels.startReel(u, { key: `raw/${u}/x.mp4`, pay: true }, s), status(403))
  await assert.rejects(reels.startReel(u, { key: 7, pay: true }, s), status(403))
  await assert.rejects(reels.startReel(u, { key, pay: true }, s), status(404))
  await assert.rejects(reels.startReel(u, { key: big, pay: true }, s), status(413))
  assert.equal(s.files[big], undefined); assert.equal(await bal(u), 20)
})
test('a reel that could not be read: its message is shown and the credits come back once', opts, async () => {
  const u = await user(), key = keyOf(u), { id } = await reels.startReel(u, { key, pay: true }, store({ [key]: 5 }))
  await finish(id, 'failed')
  const r = await reels.getReel(u, id)
  assert.equal(r.status, 'failed'); assert.equal(r.error, 'This file has no video in it.'); assert.equal(r.template, null)
  await credits.sweep(u); await credits.sweep(u); assert.equal(await bal(u), 20)
})
test('the job was lost without a word: the reel says failed, not "reading" for ever', opts, async () => {
  const u = await user(), key = keyOf(u), { id } = await reels.startReel(u, { key, pay: true }, store({ [key]: 5 }))
  await sql`UPDATE reel_templates SET status = 'reading' WHERE id = ${id}`; await sql`UPDATE jobs SET status = 'failed' WHERE payload->>'template_id' = ${id}`
  const r = await reels.getReel(u, id); assert.equal(r.status, 'failed'); assert.match(r.error!, /not charged/)
})
test('a read template is kept and listed newest first, and its credits stay spent', opts, async () => {
  const u = await user(), a = keyOf(u), b = keyOf(u), s = store({ [a]: 5, [b]: 5 })
  const one = (await reels.startReel(u, { key: a, pay: true }, s)).id; await finish(one, 'ready')
  const two = (await reels.startReel(u, { key: b, pay: true }, s)).id
  const r = await reels.getReel(u, one); assert.equal(r.status, 'ready'); assert.equal(r.template!.slots.length, 2); assert.deepEqual(r.missing, [])
  assert.deepEqual((await reels.listReels(u)).map(x => [x.id, x.status]), [[two, 'queued'], [one, 'ready']])
  await credits.sweep(u); assert.equal(await bal(u), 10)
})
test('a template from an older version asks to read the reel again', opts, async () => {
  const u = await user(), key = keyOf(u), { id } = await reels.startReel(u, { key, pay: true }, store({ [key]: 5 }))
  await finish(id, 'ready', { v: 0 })
  const r = await reels.getReel(u, id); assert.equal(r.status, 'failed'); assert.match(r.error!, /read this reel again/i)
})
test("another person's template is not found, whatever is asked", opts, async () => {
  const u = await user(), other = await user(), key = keyOf(u), { id } = await reels.startReel(u, { key, pay: true }, store({ [key]: 5 }))
  for (const x of [id, randomUUID(), 'not-an-id']) { await assert.rejects(reels.getReel(other, x), status(404)); await assert.rejects(reels.removeReel(other, x, store({})), status(404)) }
  assert.equal((await reels.listReels(other)).length, 0)
})
test('deleting: waiting = stopped, credits back, file gone; being read = in a minute; done = gone', opts, async () => {
  const u = await user(), a = keyOf(u), b = keyOf(u), s = store({ [a]: 5, [b]: 5 })
  const one = (await reels.startReel(u, { key: a, pay: true }, s)).id
  await reels.removeReel(u, one, s); assert.equal(s.files[a], undefined); assert.equal(await bal(u), 20); assert.equal((await jobs(one))[0].status, 'failed')
  const two = (await reels.startReel(u, { key: b, pay: true }, s)).id
  await sql`UPDATE jobs SET status = 'processing' WHERE payload->>'template_id' = ${two}`; await sql`UPDATE reel_templates SET status = 'reading' WHERE id = ${two}`
  await assert.rejects(reels.removeReel(u, two, s), status(409))
  await finish(two, 'ready'); await reels.removeReel(u, two, s)
  assert.equal((await reels.listReels(u)).length, 0); assert.equal(await bal(u), 15)
})
test('switched off: nothing of it can be reached', opts, async () => {
  const u = await user(); process.env.REEL_TEMPLATES = ''
  try { await assert.rejects(reels.listReels(u), status(404)); await assert.rejects(reels.startReel(u, { key: keyOf(u), pay: true }, store({})), status(404)) } finally { process.env.REEL_TEMPLATES = 'on' }
})
