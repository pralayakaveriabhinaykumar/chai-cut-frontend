import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

// The cover language (English / Native / Hybrid). Runs against a throwaway Postgres (D:\shortcut\db-test-schema\pg.mjs),
// never QA or production:
//   DATABASE_URL=postgres://postgres:pw@127.0.0.1:<port>/postgres DB_SSL=off npx tsx --test src/server/services/thumbnailLang.test.ts
const HAS_DB = !!process.env.DATABASE_URL
const opts = { skip: HAS_DB ? false : 'DATABASE_URL not set' }

let svc: typeof import('./thumbnails')
let sql: typeof import('@/lib/db').default

before(async () => {
  if (!HAS_DB) return
  sql = (await import('@/lib/db')).default
  svc = await import('./thumbnails')
})
after(async () => { if (HAS_DB) await sql.end({ timeout: 2 }) })

const PLAN = (top: string, lang?: string) => ({ from: 'captions', text: { top, key: 'KEY', bottom: 'end' }, titles: [], ...(lang ? { lang } : {}) })

/** A user with one clip 0–30 s; its words in `words`; captions `cap` ('roman' = English letters); a cover made if `plan` */
async function setup(words: string[], cap: string | null, plan?: object) {
  const [u] = await sql<{ id: string }[]>`INSERT INTO users (email) VALUES (${`t-${Math.random().toString(36).slice(2)}@example.test`}) RETURNING id`
  const [v] = await sql<{ id: string }[]>`INSERT INTO videos (user_id, source_type, title, status) VALUES (${u.id}, 'upload', 'ep', 'ready') RETURNING id`
  const [c] = await sql<{ id: string }[]>`INSERT INTO clips (video_id, start_ms, end_ms) VALUES (${v.id}, 0, 30000) RETURNING id`
  const [t] = await sql<{ id: string }[]>`INSERT INTO transcripts (video_id) VALUES (${v.id}) RETURNING id`
  for (const [i, w] of words.entries()) await sql`INSERT INTO transcript_words (transcript_id, word, start_ms, end_ms) VALUES (${t.id}, ${w}, ${i * 1000}, ${i * 1000 + 800})`
  if (cap) await sql`INSERT INTO caption_styles (clip_id, language) VALUES (${c.id}, ${cap})`
  if (plan) await sql`
    INSERT INTO clip_thumbnails (clip_id, status, more, plan, photos, choice, clip_start_ms, clip_end_ms)
    VALUES (${c.id}, 'done', false, ${sql.json(plan as never)}, ${sql.json([{ key: 'k.png', bg_key: 'b.png', style: 's' }] as never)}, ${sql.json({ texts: { s: 'picked' } } as never)}, 0, 30000)`
  return { user: u.id, clip: c.id, video: v.id }
}
const jobs = (clip: string) => sql<{ payload: Record<string, unknown>; status: string }[]>`
  SELECT payload, status FROM jobs WHERE type = 'thumbnail' AND payload->>'clip_id' = ${clip} ORDER BY created_at`

test('a Telugu clip with captions in English letters: covers would be Hybrid', opts, async () => {
  const s = await setup(['నమస్కారం', 'అందరికీ'], 'roman')
  const [st] = await svc.getThumbnails(s.user, [s.clip])
  assert.equal(st.status, 'none')
  assert.deepEqual(st.lang, { indic: true, now: 'hybrid', pending: null })
})

test('a Telugu clip with Telugu captions: Native; an English clip: English and not Indian', opts, async () => {
  const te = await setup(['నమస్కారం'], 'te')
  assert.deepEqual((await svc.getThumbnails(te.user, [te.clip]))[0].lang, { indic: true, now: 'native', pending: null })
  const en = await setup(['hello', 'everyone'], null)
  assert.deepEqual((await svc.getThumbnails(en.user, [en.clip]))[0].lang, { indic: false, now: 'english', pending: null })
})

test('making covers in a chosen language sends it to the worker', opts, async () => {
  const s = await setup(['నమస్కారం'], 'roman')
  await svc.makeThumbnails(s.user, [s.clip], false, undefined, 'native')
  const js = await jobs(s.clip)
  assert.equal(js.length, 1)
  assert.equal(js[0].payload.lang, 'native')
  // (something else: no language sent, the worker picks from the captions)
  const t = await setup(['నమస్కారం'], 'roman')
  await svc.makeThumbnails(t.user, [t.clip], false, undefined, 'klingon')
  assert.equal((await jobs(t.clip))[0].payload.lang, undefined)
})

test('changing the language of made covers: one titles-only job, shown as pending, pressed twice is still one', opts, async () => {
  const s = await setup(['నమస్కారం'], 'roman', PLAN('Namaskaram andariki', 'hybrid'))
  const before = (await svc.getThumbnails(s.user, [s.clip]))[0]
  assert.equal(before.status, 'done')
  assert.deepEqual(before.lang, { indic: true, now: 'hybrid', pending: null })

  const st = await svc.setThumbnailLang(s.user, s.clip, 'english')
  assert.equal(st.status, 'done', 'the covers stay while the titles change')
  assert.equal(st.lang?.pending, 'english')
  assert.equal(st.lang?.now, 'hybrid')
  await svc.setThumbnailLang(s.user, s.clip, 'english')
  await svc.setThumbnailLang(s.user, s.clip, 'native') // (while one is on its way: nothing new)
  const js = await jobs(s.clip)
  assert.equal(js.length, 1)
  assert.deepEqual(js[0].payload, { clip_id: s.clip, video_id: s.video, user_id: s.user, lang: 'english', titles: true })

  // The worker takes it: still pending; finished: not pending, the new language read from the plan
  await sql`UPDATE jobs SET status = 'processing' WHERE payload->>'clip_id' = ${s.clip}`
  assert.equal((await svc.getThumbnails(s.user, [s.clip]))[0].lang?.pending, 'english')
  await sql`UPDATE jobs SET status = 'done' WHERE payload->>'clip_id' = ${s.clip}`
  await sql`UPDATE clip_thumbnails SET plan = ${sql.json(PLAN('Hello all', 'english') as never)} WHERE clip_id = ${s.clip}`
  const done = (await svc.getThumbnails(s.user, [s.clip]))[0]
  assert.equal(done.status, 'done', 'a finished titles job does not mark the covers failed')
  assert.deepEqual(done.lang, { indic: true, now: 'english', pending: null })
})

test('a failed titles job: covers stay, nothing pending', opts, async () => {
  const s = await setup(['నమస్కారం'], 'roman', PLAN('Namaskaram', 'hybrid'))
  await svc.setThumbnailLang(s.user, s.clip, 'native')
  await sql`UPDATE jobs SET status = 'failed' WHERE payload->>'clip_id' = ${s.clip}`
  const st = (await svc.getThumbnails(s.user, [s.clip]))[0]
  assert.equal(st.status, 'done')
  assert.deepEqual(st.lang, { indic: true, now: 'hybrid', pending: null })
})

test('the same language again does nothing', opts, async () => {
  const s = await setup(['నమస్కారం'], 'roman', PLAN('Namaskaram', 'hybrid'))
  await svc.setThumbnailLang(s.user, s.clip, 'hybrid')
  assert.equal((await jobs(s.clip)).length, 0)
})

test('old covers without a saved language: read from their words', opts, async () => {
  const native = await setup(['నమస్కారం'], 'roman', PLAN('నమస్కారం'))
  assert.equal((await svc.getThumbnails(native.user, [native.clip]))[0].lang?.now, 'native')
  const hybrid = await setup(['నమస్కారం'], 'te', PLAN('Namaskaram'))
  assert.equal((await svc.getThumbnails(hybrid.user, [hybrid.clip]))[0].lang?.now, 'hybrid')
})

test('refused: English clip to Native, covers not made, typed words, a made-up language, someone else’s clip', opts, async () => {
  const code = (p: Promise<unknown>) => p.then(() => 0, (e: { status?: number }) => e.status ?? -1)
  const en = await setup(['hello'], null, PLAN('Hello', 'english'))
  assert.equal(await code(svc.setThumbnailLang(en.user, en.clip, 'native')), 400)
  assert.equal(await code(svc.setThumbnailLang(en.user, en.clip, 'hybrid')), 400)
  const none = await setup(['నమస్కారం'], 'roman')
  assert.equal(await code(svc.setThumbnailLang(none.user, none.clip, 'english')), 400)
  const typed = await setup(['నమస్కారం'], 'roman', { ...PLAN('My words'), from: 'typed' })
  assert.equal(await code(svc.setThumbnailLang(typed.user, typed.clip, 'english')), 400)
  const s = await setup(['నమస్కారం'], 'roman', PLAN('Namaskaram', 'hybrid'))
  assert.equal(await code(svc.setThumbnailLang(s.user, s.clip, 'klingon')), 400)
  assert.equal(await code(svc.setThumbnailLang(en.user, s.clip, 'english')), 404)
  assert.equal((await jobs(s.clip)).length, 0)
})

test('language changes do not use up the 60 new thumbnails a day', opts, async () => {
  const s = await setup(['నమస్కారం'], 'roman', PLAN('Namaskaram', 'hybrid'))
  for (let i = 0; i < 60; i++) await sql`INSERT INTO jobs (type, payload, status) VALUES ('thumbnail', ${sql.json({ clip_id: s.clip, user_id: s.user, lang: 'english', titles: true })}, 'done')`
  const t = await setup(['నమస్కారం'], 'roman')
  await sql`UPDATE videos SET user_id = ${s.user} WHERE id = ${t.video}`
  const [st] = await svc.makeThumbnails(s.user, [t.clip])
  assert.equal(st.status, 'queued')
})
