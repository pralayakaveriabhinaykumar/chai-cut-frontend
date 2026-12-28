import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

// "Use template" (spec 014): a template + the person's video(s) -> a normal clip. Real Postgres (local):
//   DB_SSL=off DATABASE_URL=postgresql://postgres:local@127.0.0.1:5433/shortcut_local npx tsx --test src/server/services/reelTemplateUse.test.ts
const HAS_DB = !!process.env.DATABASE_URL
const opts = { skip: HAS_DB ? false : 'DATABASE_URL not set' }

let sql: typeof import('@/lib/db').default
let credits: typeof import('./credits')
let uses: typeof import('./reelTemplateUse')
const users: string[] = []
const song = async (_u: string, id: string) => ({ storage_path: `audio/test/${id}.mp3` })
const status = (n: number, code?: string) => (e: { status?: number; code?: string }) => e.status === n && (!code || e.code === code)

const slot = (a: number, b: number) => ({ start_ms: a, end_ms: b, layout: 'full', crop: [], speed: 1, transition_in: { type: 'cut', ms: 0 }, score: 1 })
const template = (kind: 'montage' | 'talking', lens = [1500, 1000, 1500]) => {
  let t = 0
  const slots = lens.map(n => slot(t, t += n))
  return { v: 1, duration_ms: t, aspect: '9:16', fps: 30, kind, slots, texts: [], captions: { on: kind === 'talking', styles: ['tpl:clean'], position: 'bottom', score: 1 },
    music: { tempo: 120, beats: [], downbeats: [], score: 1 }, look: { brightness: 0, contrast: 0, saturation: 0, score: 0 } }
}
async function user(have = 20) {
  const [u] = await sql<{ id: string }[]>`INSERT INTO users (email, plan) VALUES (${`use-test-${randomUUID()}@example.test`}, 'starter') RETURNING id`
  users.push(u.id)
  if (have) await credits.grant(u.id, { kind: 'plan', amount: have, expiresAt: new Date(Date.now() + 30 * 86_400_000), sourceRef: `use:${u.id}` })
  return u.id
}
async function reel(uid: string, t: unknown = template('montage')) {
  const [r] = await sql<{ id: string }[]>`INSERT INTO reel_templates (user_id, source_key, status, template) VALUES (${uid}, ${`template-reels/${uid}/${randomUUID()}.mp4`}, 'ready', ${sql.json(t as never)}) RETURNING id`
  return r.id
}
async function video(uid: string, ms: number | null = 60_000, state = 'ready') {
  const [v] = await sql<{ id: string }[]>`INSERT INTO videos (user_id, source_type, storage_path, duration_ms, status, width, height) VALUES (${uid}, 'upload', ${`raw/${uid}/${randomUUID()}.mp4`}, ${ms}, ${state}, 1080, 1920) RETURNING id`
  return v.id
}
const words = async (videoId: string, from: number, n: number) => {
  const [t] = await sql<{ id: string }[]>`INSERT INTO transcripts (video_id, language) VALUES (${videoId}, 'en') RETURNING id`
  for (let i = 0; i < n; i++) await sql`INSERT INTO transcript_words (transcript_id, word, start_ms, end_ms) VALUES (${t.id}, ${`word${i}`}, ${from + i * 400}, ${from + i * 400 + 300})`
}
/** What the worker leaves behind for a video */
const read = async (videoId: string, how: 'ready' | 'failed' = 'ready', fps = 30) => {
  await sql`UPDATE video_reads SET status = ${how}, fps = ${fps}, width = 1080, height = 1920, cuts = '[]'::jsonb, faces = '[]'::jsonb WHERE video_id = ${videoId}`
  await sql`UPDATE jobs SET status = ${how === 'ready' ? 'done' : 'failed'} WHERE type = 'read_template_video' AND payload->>'video_id' = ${videoId}`
}
const clipsOf = (uid: string) => sql<{ id: string; video_id: string; start_ms: number; end_ms: number }[]>`SELECT c.id, c.video_id, c.start_ms, c.end_ms FROM clips c JOIN videos v ON v.id = c.video_id WHERE v.user_id = ${uid}`
const readJobs = (videoId: string) => sql`SELECT 1 FROM jobs WHERE type = 'read_template_video' AND payload->>'video_id' = ${videoId}`
const bal = async (uid: string) => (await credits.balance(uid)).balance

before(async () => {
  process.env.REEL_TEMPLATES = 'on'
  if (!HAS_DB) return
  assert.match(process.env.DATABASE_URL!, /127\.0\.0\.1|localhost/, 'only on a local database')
  process.env.CREDITS_MODE = 'on'; process.env.CREDITS_FREE_SIGNUP = '0'
  sql = (await import('@/lib/db')).default; credits = await import('./credits'); uses = await import('./reelTemplateUse')
  await credits.ensureCreditsSchema()
  // As the new worker makes them at start-up (jobs/read_template_video.ts, index.ts)
  await sql`CREATE TABLE IF NOT EXISTS video_reads (video_id uuid NOT NULL REFERENCES videos(id) ON DELETE CASCADE, from_ms integer NOT NULL, to_ms integer NOT NULL, fps real, width integer, height integer,
    cuts jsonb, faces jsonb, status text NOT NULL DEFAULT 'queued', error text, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (video_id, from_ms, to_ms))`
  await sql`ALTER TABLE jobs DROP CONSTRAINT IF EXISTS jobs_type_check`
})
after(async () => {
  if (!HAS_DB) return
  await sql`DELETE FROM jobs WHERE payload->>'user_id' = ANY(${users})`
  for (const t of ['credit_ledger', 'credit_holds', 'credit_grants', 'videos']) await sql`DELETE FROM ${sql(t)} WHERE user_id = ANY(${users})`
  await sql`DELETE FROM users WHERE id = ANY(${users})`; await sql.end()
})

test('a template on one video: read first, then one normal clip, for free, however many ask at once', opts, async () => {
  const u = await user(), r = await reel(u), v = await video(u)
  const { use_id } = await uses.useReel(u, r, { video_ids: [v] })
  assert.equal((await uses.getUse(u, use_id, song)).status, 'waiting'); assert.equal((await clipsOf(u)).length, 0)
  await read(v)
  await Promise.all([1, 2, 3].map(() => uses.getUse(u, use_id, song)))
  const done = await uses.getUse(u, use_id, song), clips = await clipsOf(u)
  assert.equal(done.status, 'ready'); assert.equal(clips.length, 1); assert.equal(done.clip_id, clips[0].id)
  const parts = await sql`SELECT start_ms, end_ms FROM segments WHERE clip_id = ${clips[0].id} ORDER BY sort_order`
  assert.equal(parts.length, 3); assert.equal(await bal(u), 20)
})
test('pressed twice: the same use, not two clips; used again later: the video is not read again', opts, async () => {
  const u = await user(), r = await reel(u), v = await video(u)
  const [a, b] = await Promise.all([uses.useReel(u, r, { video_ids: [v] }), uses.useReel(u, r, { video_ids: [v] })])
  assert.equal(a.use_id, b.use_id); await read(v); await uses.getUse(u, a.use_id, song)
  const again = await uses.useReel(u, r, { video_ids: [v] }); assert.notEqual(again.use_id, a.use_id)
  assert.equal((await uses.getUse(u, again.use_id, song)).status, 'ready')
  assert.equal((await readJobs(v)).length, 1); assert.equal((await clipsOf(u)).length, 2)
})
test('a long video: a part of at most 5 minutes, and every picture comes from that part', opts, async () => {
  const u = await user(), r = await reel(u), v = await video(u, 7_200_000)
  await sql`INSERT INTO video_moments (video_id, moments) VALUES (${v}, ${sql.json([{ start_ms: 3_600_000, end_ms: 3_640_000, score: 90 }])})`
  const { use_id } = await uses.useReel(u, r, { video_ids: [v] }); await read(v); assert.equal((await uses.getUse(u, use_id, song)).status, 'ready')
  const [c] = await clipsOf(u); assert.ok(c.end_ms - c.start_ms <= 300_000 && c.start_ms <= 3_600_000 && c.end_ms >= 3_640_000)
  const at = await sql<{ t: number }[]>`SELECT b.source_offset_ms AS t FROM crop_boxes b JOIN segments s ON s.id = b.segment_id WHERE s.clip_id = ${c.id}`
  assert.equal(at.length, 3); assert.ok(at.every(x => x.t >= 0 && x.t < c.end_ms - c.start_ms), JSON.stringify(at)) // (the clip's own video: from the clip's start)
})
test('two long videos: the other one is shown from its own part, counted from its own start', opts, async () => {
  const u = await user(), r = await reel(u, template('montage', Array(8).fill(1000))), a = await video(u, 1_200_000), b = await video(u, 1_200_000)
  for (const v of [a, b]) await sql`INSERT INTO video_moments (video_id, moments) VALUES (${v}, ${sql.json([{ start_ms: 800_000, end_ms: 830_000, score: 90 }])})`
  const { use_id } = await uses.useReel(u, r, { video_ids: [a, b] }); await read(a); await read(b); assert.equal((await uses.getUse(u, use_id, song)).status, 'ready')
  const [c] = await clipsOf(u); assert.equal(c.video_id, a); assert.ok(c.start_ms > 0)
  const boxes = await sql<{ v: string | null; t: number }[]>`SELECT b.source_video_id AS v, b.source_offset_ms AS t FROM crop_boxes b JOIN segments s ON s.id = b.segment_id WHERE s.clip_id = ${c.id}`
  assert.ok(boxes.some(x => x.v === b)); assert.ok(boxes.every(x => x.v ? x.t >= c.start_ms && x.t < c.end_ms : x.t >= 0 && x.t < 300_000), JSON.stringify(boxes))
})
test('a part from the middle starts on a frame of the video, also on the clip its captions were made on', opts, async () => {
  const u = await user(), r = await reel(u, template('talking')), v = await video(u, 1_200_000), fps = 30000 / 1001
  await sql`INSERT INTO video_moments (video_id, moments) VALUES (${v}, ${sql.json([{ start_ms: 684_000, end_ms: 715_000, score: 90 }])})`
  const { use_id } = await uses.useReel(u, r, { video_ids: [v], pay: true }); const [before] = await clipsOf(u)
  await words(v, before.start_ms + 2000, 60); await sql`UPDATE jobs SET status = 'done' WHERE type = 'transcribe' AND payload->>'video_id' = ${v}`; await read(v, 'ready', fps)
  const s = await uses.getUse(u, use_id, song); assert.equal(s.status, 'ready', s.error ?? '')
  const all = await clipsOf(u); assert.equal(all.length, 1)
  const f = all[0].start_ms * fps / 1000; assert.ok(Math.abs(f - Math.round(f)) < 0.07, `start ${all[0].start_ms} = frame ${f}`)
})
test('its reading stopped without a word: says so, and using it again reads it again', opts, async () => {
  const u = await user(), r = await reel(u), v = await video(u), { use_id } = await uses.useReel(u, r, { video_ids: [v] })
  await sql`UPDATE video_reads SET status = 'reading', tries = 3 WHERE video_id = ${v}`; await sql`UPDATE jobs SET status = 'failed' WHERE payload->>'video_id' = ${v}`
  assert.match((await uses.getUse(u, use_id, song)).error!, /could not be read/)
  const again = await uses.useReel(u, r, { video_ids: [v] }); assert.equal((await readJobs(v)).length, 2)
  // (a fresh start: the worker gives up on the third try of one asking, not of all of them)
  assert.equal((await sql`SELECT tries FROM video_reads WHERE video_id = ${v}`)[0].tries, 0)
  assert.equal((await uses.getUse(u, again.use_id, song)).status, 'waiting'); await read(v); assert.equal((await uses.getUse(u, again.use_id, song)).status, 'ready')
})
test('one of two videos deleted meanwhile: made from the other; the only one deleted: says so, no clip', opts, async () => {
  const u = await user(), r = await reel(u), a = await video(u), b = await video(u)
  const two = await uses.useReel(u, r, { video_ids: [a, b] }); await read(b); await sql`DELETE FROM videos WHERE id = ${a}`
  assert.equal((await uses.getUse(u, two.use_id, song)).status, 'ready'); assert.equal((await clipsOf(u))[0].video_id, b)
  const one = await uses.useReel(u, r, { video_ids: [b] }); await sql`DELETE FROM videos WHERE id = ${b}`
  const s = await uses.getUse(u, one.use_id, song); assert.equal(s.status, 'failed'); assert.match(s.error!, /was deleted/); assert.equal((await clipsOf(u)).length, 0)
})
test('a video that could not be read, or is too short: a plain message and no clip', opts, async () => {
  const u = await user(), r = await reel(u), v = await video(u), short = await video(u, 900)
  const x = await uses.useReel(u, r, { video_ids: [v] }); await read(v, 'failed')
  assert.match((await uses.getUse(u, x.use_id, song)).error!, /could not be read/)
  const y = await uses.useReel(u, r, { video_ids: [short] }); await read(short)
  assert.match((await uses.getUse(u, y.use_id, song)).error!, /too short/); assert.equal((await clipsOf(u)).length, 0)
  // tried again: read again
  await uses.useReel(u, r, { video_ids: [v] }); assert.equal((await readJobs(v)).length, 2)
})
test('only your own videos that are ready, 1 to 5 of them; only your own template and use', opts, async () => {
  const u = await user(), other = await user(), r = await reel(u), mine = await video(u), theirs = await video(other), not = await video(u, null, 'uploaded')
  await assert.rejects(uses.useReel(u, r, { video_ids: [theirs] }), status(404))
  await assert.rejects(uses.useReel(u, r, { video_ids: [mine, theirs] }), status(404))
  await assert.rejects(uses.useReel(other, r, { video_ids: [theirs] }), status(404))
  await assert.rejects(uses.useReel(u, r, { video_ids: [not] }), status(409))
  for (const bad of [[], undefined, 'x', ['x'], [1], Array.from({ length: 6 }, () => randomUUID())]) await assert.rejects(uses.useReel(u, r, { video_ids: bad }), status(400))
  const { use_id } = await uses.useReel(u, r, { video_ids: [mine] })
  for (const id of [use_id, randomUUID(), 'x']) await assert.rejects(uses.getUse(other, id, song), status(404))
})
test('a talking template on a video with no words: asks, makes captions at their price, then the clip', opts, async () => {
  const u = await user(), r = await reel(u, template('talking')), v = await video(u, 90_000)
  await assert.rejects(uses.useReel(u, r, { video_ids: [v] }), (e: { credits?: number }) => status(402, 'captions_cost')(e as never) && e.credits === 4)
  assert.equal((await clipsOf(u)).length, 0); assert.equal((await readJobs(v)).length, 0)
  const { use_id } = await uses.useReel(u, r, { video_ids: [v], pay: true }); assert.equal(await bal(u), 16)
  await read(v); assert.equal((await uses.getUse(u, use_id, song)).status, 'waiting')
  await words(v, 2000, 60); await sql`UPDATE jobs SET status = 'done' WHERE type = 'transcribe' AND payload->>'video_id' = ${v}`
  assert.equal((await uses.getUse(u, use_id, song)).status, 'ready'); assert.equal((await clipsOf(u)).length, 1)
})
test('a talking template on a video with words: no captions paid for', opts, async () => {
  const u = await user(), r = await reel(u, template('talking')), v = await video(u); await words(v, 1000, 100)
  const { use_id } = await uses.useReel(u, r, { video_ids: [v] }); await read(v)
  assert.equal((await uses.getUse(u, use_id, song)).status, 'ready'); assert.equal(await bal(u), 20)
})
test('its captions failed: says so, credits back, no half-made clip left', opts, async () => {
  const u = await user(), r = await reel(u, template('talking')), v = await video(u)
  const { use_id } = await uses.useReel(u, r, { video_ids: [v], pay: true }); await read(v)
  await sql`UPDATE jobs SET status = 'failed' WHERE type = 'transcribe' AND payload->>'video_id' = ${v}`
  const s = await uses.getUse(u, use_id, song); assert.equal(s.status, 'failed'); assert.match(s.error!, /words/)
  assert.equal((await clipsOf(u)).length, 0); await credits.sweep(u); assert.equal(await bal(u), 20)
})
test('too few credits for the captions: nothing is left behind', opts, async () => {
  const u = await user(1), r = await reel(u, template('talking')), v = await video(u)
  await assert.rejects(uses.useReel(u, r, { video_ids: [v], pay: true }), status(402))
  assert.equal((await clipsOf(u)).length, 0); assert.equal((await readJobs(v)).length, 0); assert.equal(await bal(u), 1)
})
test('music: the nearest of our songs, the one picked, or none; talking has none by itself', opts, async () => {
  const u = await user(), r = await reel(u), t = await reel(u, template('talking')), v = await video(u); await words(v, 1000, 100)
  const near = await uses.songsFor(u, r); assert.equal(near.length, 3)
  const tracks = async (tpl: string, song_id?: string | null) => {
    const { use_id } = await uses.useReel(u, tpl, { video_ids: [v], ...(song_id === undefined ? {} : { song_id }) }); await read(v)
    const s = await uses.getUse(u, use_id, song); assert.equal(s.status, 'ready', s.error ?? '')
    return (await sql<{ p: string }[]>`SELECT storage_path AS p FROM audio_tracks WHERE clip_id = ${s.clip_id}`).map(x => x.p)
  }
  assert.deepEqual(await tracks(r), [`audio/test/${near[0].id}.mp3`]); assert.deepEqual(await tracks(r, near[2].id), [`audio/test/${near[2].id}.mp3`])
  assert.deepEqual(await tracks(r, null), []); assert.deepEqual(await tracks(t), [])
  await assert.rejects(uses.useReel(u, r, { video_ids: [v], song_id: 'nope' }), status(404))
})
test('the maker died half-way: the next look finishes the same clip', opts, async () => {
  const u = await user(), r = await reel(u), v = await video(u), { use_id } = await uses.useReel(u, r, { video_ids: [v] }); await read(v)
  await sql`UPDATE template_uses SET status = 'making', updated_at = now() WHERE id = ${use_id}`
  assert.equal((await uses.getUse(u, use_id, song)).status, 'making')
  await sql`UPDATE template_uses SET updated_at = now() - interval '3 minutes' WHERE id = ${use_id}`
  assert.equal((await uses.getUse(u, use_id, song)).status, 'ready'); assert.equal((await clipsOf(u)).length, 1)
})
