import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

// One tap, one charge: every paid tool pressed 20 times at once makes one job and takes its credits once. Real Postgres, a local one:
//   DATABASE_URL=postgresql://postgres@127.0.0.1:5439/full_new DB_SSL=off npx tsx --test src/server/services/oneCharge.test.ts
// (reels: reelTemplates.test.ts; Clean sound: cleanSoundCredits.test.ts)
const LOCAL = /@(127\.0\.0\.1|localhost)[:/]/.test(process.env.DATABASE_URL ?? '')
const db = { skip: LOCAL ? false : 'needs a local database' }
Object.assign(process.env, { HOOKS: 'on', CREDITS_MODE: 'on', CREDITS_FREE_SIGNUP: '0', R2_ENDPOINT: 'http://127.0.0.1:9', R2_ACCESS_KEY_ID: 'x', R2_SECRET_ACCESS_KEY: 'x', R2_BUCKET_NAME: 'b' })
const START = 500, MIN = 60_000
const users: string[] = []
let sql: typeof import('@/lib/db').default
let credits: typeof import('./credits')

before(async () => {
  if (!LOCAL) return
  sql = (await import('@/lib/db')).default
  credits = await import('./credits')
  await credits.ensureCreditsSchema()
  await (await import('./aiUsage')).ensureAiUsageSchema()
})
after(async () => {
  if (!LOCAL) return
  if (users.length) {
    await sql`DELETE FROM jobs WHERE payload->>'user_id' = ANY(${users})`
    await sql`DELETE FROM users WHERE id = ANY(${users})`
  }
  await sql.end({ timeout: 2 })
})

async function setup(amount = START) {
  const [u] = await sql<{ id: string }[]>`INSERT INTO users (email, plan) VALUES (${`one-${crypto.randomUUID()}@example.test`}, 'starter') RETURNING id`
  users.push(u.id)
  await credits.grant(u.id, { kind: 'plan', amount, expiresAt: new Date(Date.now() + 9e8), sourceRef: `one:${u.id}` })
  const [v] = await sql<{ id: string }[]>`INSERT INTO videos (user_id, source_type, storage_path, status, duration_ms) VALUES (${u.id}, 'upload', 'raw/t.mp4', 'ready', ${60 * MIN}) RETURNING id`
  const [c] = await sql<{ id: string }[]>`INSERT INTO clips (video_id, start_ms, end_ms, status) VALUES (${v.id}, 0, 60000, 'draft') RETURNING id`
  return { u: u.id, v: v.id, c: c.id }
}
/** 20 presses at once; what they answered */
const press = <T>(fn: () => Promise<T>) => Promise.allSettled(Array.from({ length: 20 }, fn))
const spent = async (u: string) => {
  const rows = await sql<{ amount: number }[]>`SELECT amount FROM credit_holds WHERE user_id = ${u} AND status <> 'released'`
  return { times: rows.length, credits: rows.reduce((n, r) => n + r.amount, 0) }
}
const jobs = async (type: string, u: string) => (await sql`SELECT id FROM jobs WHERE type = ${type} AND payload->>'user_id' = ${u}`).length
/** Nothing but the refusals a second press may get */
const only = (r: PromiseSettledResult<unknown>[], ...allowed: number[]) => {
  for (const x of r) if (x.status === 'rejected') assert.ok(allowed.includes(x.reason?.status), String(x.reason?.stack ?? x.reason))
  assert.ok(r.some(x => x.status === 'fulfilled'), 'nobody got through')
}

test('export', db, async () => {
  const { u, c } = await setup()
  const { queueRender } = await import('./export')
  only(await press(() => queueRender(u, c)), 409)
  assert.deepEqual([await jobs('render', u), (await spent(u)).times], [1, 1])
})

test('export with fresh captions: one reading, both charges once', db, async () => {
  const { u, c } = await setup()
  const { queueRender } = await import('./export')
  only(await press(() => queueRender(u, c, '1080p', true)), 409)
  assert.deepEqual([await jobs('transcribe', u), (await spent(u)).times], [1, 2])
})

test('an export that cannot be paid leaves the clip as it was', db, async () => {
  const { u, c } = await setup(1)
  await sql`UPDATE credit_grants SET remaining = 0 WHERE user_id = ${u}`
  const { queueRender } = await import('./export')
  await assert.rejects(queueRender(u, c), (e: { status?: number }) => e.status === 402)
  const [row] = await sql`SELECT status FROM clips WHERE id = ${c}`
  assert.equal(row.status, 'draft')
  assert.equal(await jobs('render', u), 0)
})

test('an export that fails after its fresh captions worked gives the export’s credits back, once; the captions stay paid', db, async () => {
  const { u, c } = await setup()
  const { queueRender } = await import('./export')
  await queueRender(u, c, '1080p', true)
  // (the worker: the words are read, the export is queued, then it fails)
  await sql`UPDATE jobs SET status = 'done' WHERE type = 'transcribe' AND payload->>'user_id' = ${u}`
  await credits.sweep(u)
  await sql`INSERT INTO jobs (type, payload, status) VALUES ('render', ${sql.json({ clip_id: c, user_id: u })}, 'queued')`
  await credits.sweep(u)
  assert.equal((await spent(u)).times, 2)
  await sql`UPDATE jobs SET status = 'failed', error = 'boom' WHERE type = 'render' AND payload->>'user_id' = ${u}`
  await press(() => credits.sweep(u))
  const left = await sql<{ ref_type: string }[]>`SELECT ref_type FROM credit_holds WHERE user_id = ${u} AND status <> 'released'`
  assert.deepEqual(left.map(r => r.ref_type), ['caption'])
  assert.equal((await credits.balance(u)).balance, START - 2)
})

test('the export runs with the old words when its fresh captions fail: still paid, until the export itself fails', db, async () => {
  const { u, c } = await setup()
  const { queueRender } = await import('./export')
  await queueRender(u, c, '1080p', true)
  await sql`INSERT INTO jobs (type, payload, status) VALUES ('render', ${sql.json({ clip_id: c, user_id: u })}, 'queued')`
  await sql`UPDATE jobs SET status = 'failed', error = 'no words' WHERE type = 'transcribe' AND payload->>'user_id' = ${u}`
  await credits.sweep(u)
  const open = async () => (await sql<{ ref_type: string }[]>`SELECT ref_type FROM credit_holds WHERE user_id = ${u} AND status <> 'released'`).map(r => r.ref_type)
  assert.deepEqual(await open(), ['render'])
  await sql`UPDATE jobs SET status = 'failed', error = 'boom' WHERE type = 'render' AND payload->>'user_id' = ${u}`
  await credits.sweep(u)
  assert.deepEqual(await open(), [])
  assert.equal((await credits.balance(u)).balance, START)
})

test('an export beside another tool on the same clip: neither stops the other', db, async () => {
  const { queueRender } = await import('./export')
  const { queueRetranscribe } = await import('./transcribe')
  const { startSubEdit, trackSubjects, addSubject } = await import('./subjects')
  const { makeHook } = await import('./hooks')
  const beside: Record<string, { fresh?: boolean; go: (u: string, c: string) => Promise<unknown> }> = {
    captions: { fresh: true, go: (u, c) => queueRetranscribe(u, c, 'unknown') },
    'Sub-edit': { go: (u, c) => startSubEdit(u, c, { pay: true }) },
    people: { go: (u, c) => trackSubjects(u, c, { pay: true, all: true }) },
    hook: { go: (u, c) => makeHook(u, c, { pay: true }) },
  }
  for (const [name, { fresh, go }] of Object.entries(beside)) {
    for (let i = 0; i < 16; i++) {
      const { u, v, c } = await setup()
      if (name === 'people') await addSubject(u, c, { mark_ms: 1000, x: 0.5, y: 0.5 })
      if (name === 'hook') {
        const [t] = await sql<{ id: string }[]>`INSERT INTO transcripts (video_id, whole_video, language) VALUES (${v}, true, 'en') RETURNING id`
        await sql`INSERT INTO transcript_words (transcript_id, word, start_ms, end_ms) VALUES (${t.id}, 'hello', 1000, 1500)`
      }
      const both = await Promise.allSettled([queueRender(u, c, '1080p', fresh), new Promise(r => setTimeout(r, i % 12)).then(() => go(u, c))])
      for (const x of both) if (x.status === 'rejected') assert.ok(x.reason?.status, `${name}: ${x.reason?.message}`)
      const s = await spent(u)
      assert.equal((await credits.balance(u)).balance + s.credits, START, name)
    }
  }
})

test('captions: every press gets the same reading; another language is another reading', db, async () => {
  const { u, c } = await setup()
  const { queueRetranscribe } = await import('./transcribe')
  const r = await press(() => queueRetranscribe(u, c, 'unknown'))
  only(r)
  assert.equal(new Set(r.map(x => x.status === 'fulfilled' && x.value)).size, 1)
  assert.deepEqual([await jobs('transcribe', u), (await spent(u)).times], [1, 1])
  await queueRetranscribe(u, c, 'te-IN')
  assert.equal(await jobs('transcribe', u), 2)
})

test('captions that failed give their credits back once, and can be pressed again', db, async () => {
  const { u, c } = await setup()
  const { queueRetranscribe } = await import('./transcribe')
  await queueRetranscribe(u, c, 'unknown')
  await sql`UPDATE jobs SET status = 'failed' WHERE payload->>'user_id' = ${u}`
  await press(() => credits.sweep(u))
  assert.equal((await credits.balance(u)).balance, START)
  await queueRetranscribe(u, c, 'unknown')
  assert.deepEqual([await jobs('transcribe', u), (await spent(u)).times], [2, 1])
})

test('Make my clips', db, async () => {
  const { u, v } = await setup()
  const { createAutoClips } = await import('./videos')
  only(await press(() => createAutoClips(u, v, 3)), 409)
  assert.deepEqual([await jobs('ai_edit', u), await spent(u)], [1, { times: 1, credits: 21 }])
})

test('Make my clips on two videos at once cannot pass the day’s limit together', db, async () => {
  const { u, v } = await setup()
  const { safetyFor } = await import('@/lib/aiLimits')
  const left = 3
  const [old] = await sql<{ id: string }[]>`INSERT INTO videos (user_id, source_type, duration_ms) VALUES (${u}, 'upload', ${60 * MIN}) RETURNING id`
  await sql`INSERT INTO ai_edit_jobs (video_id, clip_count, status) VALUES (${old.id}, ${safetyFor('starter').aiClips - left}, 'confirm')`
  const [v2] = await sql<{ id: string }[]>`INSERT INTO videos (user_id, source_type, storage_path, status, duration_ms) VALUES (${u}, 'upload', 'raw/t2.mp4', 'ready', ${60 * MIN}) RETURNING id`
  const { createAutoClips } = await import('./videos')
  only(await Promise.allSettled([createAutoClips(u, v, left), createAutoClips(u, v2.id, left)]), 429)
  assert.equal((await spent(u)).credits, left * 7)
})

test('following people', db, async () => {
  const { u, c } = await setup()
  const s = await import('./subjects')
  await s.addSubject(u, c, { mark_ms: 1000, x: 0.5, y: 0.5 })
  only(await press(() => s.trackSubjects(u, c, { all: true, pay: true })))
  assert.deepEqual([await jobs('track_subjects', u), (await spent(u)).times], [1, 1])
})

test('angles', db, async () => {
  const { u, c } = await setup()
  const s = await import('./subjects')
  only(await press(() => s.scanAngles(u, c, { pay: true })))
  assert.deepEqual([await jobs('track_subjects', u), (await spent(u)).times], [1, 1])
})

test('Sub-edit read by the server', db, async () => {
  const { u, c } = await setup()
  const s = await import('./subjects')
  only(await press(() => s.startSubEdit(u, c, { pay: true })))
  assert.deepEqual([await jobs('track_subjects', u), (await spent(u)).times], [1, 1])
})

test('people, angles and Sub-edit pressed together pay for the clip once', db, async () => {
  const { u, c } = await setup()
  const s = await import('./subjects')
  await s.addSubject(u, c, { mark_ms: 1000, x: 0.5, y: 0.5 })
  only(await Promise.allSettled([s.trackSubjects(u, c, { pay: true }), s.scanAngles(u, c, { pay: true }), s.startSubEdit(u, c, { pay: true })]))
  assert.deepEqual([await jobs('track_subjects', u), (await spent(u)).times], [3, 1])
})

test('Sub-edit read on the phone', db, async () => {
  const { u, c } = await setup()
  const { keepDeviceReading, DEVICE_READER } = await import('./deviceReading')
  const frames = Array.from({ length: 721 }, (_, i) => ({ t: Math.min(60_000, (i * 1000) / 12), s: [{ p: 0, x: 0.4, y: 0.2, w: 0.2, h: 0.3, m: 0.1, k: 'f', q: 120.5, a: 0.4, v: 0.2, s: 1.2, yw: 3.5, sm: 1.1, mw: 0.4 }], n: 1, hp: [[0.5, 0.6, 0.3, -9, -9, -9, -9, -9]], ac: [0.5, 0.4, 0.1] }))
  const reading = {
    version: 2, reader: { kind: 'device', version: DEVICE_READER, portOf: 'x', groups: [] }, fps: 12, width: 1920, height: 1080, startMs: 0, endMs: 60_000, cuts: [], picture: null, voice: frames.map(() => 0.5),
    people: [{ id: 0, thumb: null, seenMs: 9000, alive: true, bestMs: 15_000, bestBox: [0.4, 0.2, 0.2, 0.3] }], frames, voices: [{ p: 0, like: Array(150).fill(0.9) }], voiceStep: 400, crowd: [],
  }
  const files = new Set<string>()
  const io = { put: async (k: string) => { files.add(k) }, remove: async (k: string) => { files.delete(k) } }
  only(await press(() => keepDeviceReading(u, c, reading, true, io)))
  assert.equal((await spent(u)).times, 1)
  const [row] = await sql<{ key: string }[]>`SELECT subedit->>'cast' AS key FROM clips WHERE id = ${c}`
  assert.ok(files.has(row.key), 'the reading the clip names is there')
})

test('a hook', db, async () => {
  const { u, v, c } = await setup()
  const [t] = await sql<{ id: string }[]>`INSERT INTO transcripts (video_id, whole_video, language) VALUES (${v}, true, 'en') RETURNING id`
  await sql`INSERT INTO transcript_words (transcript_id, word, start_ms, end_ms) VALUES (${t.id}, 'hello', 1000, 1500)`
  const { makeHook } = await import('./hooks')
  only(await press(() => makeHook(u, c, { pay: true })))
  assert.deepEqual([await jobs('make_hook', u), (await spent(u)).times], [1, 1])
})

test('Ask AI: 20 at once cannot pass the minute’s limit', db, async () => {
  const { u, v } = await setup()
  const { safetyFor } = await import('@/lib/aiLimits')
  const { beginAiAction } = await import('./aiUsage')
  const most = safetyFor('starter').requestsPerMinute
  const r = await Promise.allSettled(Array.from({ length: most + 10 }, () => beginAiAction(u, 'ask_ai', v)))
  only(r, 429)
  assert.equal(r.filter(x => x.status === 'fulfilled').length, most)
  assert.equal((await spent(u)).times, most)
})

test('an upload finished 20 times at once is one video, read and paid once', db, async () => {
  const { u } = await setup()
  const { r2 } = await import('@/lib/r2')
  r2.send = (async () => ({ ContentLength: 1000 })) as never
  const { completeUpload } = await import('./ingest')
  const r = await press(() => completeUpload(u, `raw/${u}/same.mp4`, 10 * MIN))
  only(r)
  assert.equal(new Set(r.map(x => x.status === 'fulfilled' && x.value.video_id)).size, 1)
  assert.equal((await sql`SELECT id FROM videos WHERE user_id = ${u} AND storage_path = ${`raw/${u}/same.mp4`}`).length, 1)
  assert.equal((await sql`SELECT id FROM reading_usage WHERE user_id = ${u}`).length, 1)
})
