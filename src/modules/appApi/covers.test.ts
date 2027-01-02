import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import { NextRequest } from 'next/server'

// Covers from the phone (plan 7.10). Needs a LOCAL Postgres, as security.test.ts
const LOCAL = /@(127\.0\.0\.1|localhost)[:/]/.test(process.env.DATABASE_URL ?? '') && !!process.env.AUTH_SECRET
const db = { skip: LOCAL ? false : 'needs a local database' }
/* eslint-disable @typescript-eslint/no-explicit-any */
let user = '', other = '', token = '', theirs = '', clip = '', video = ''
const q = async () => (await import('@/lib/db')).default

before(async () => {
  if (!LOCAL) return
  const sql = await q(), { issueSession } = await import('./tokens')
  const mk = async () => { const [{ id: u }] = await sql<{ id: string }[]>`INSERT INTO users (email, plan, "emailVerified") VALUES (${`cov-${crypto.randomUUID()}@x.test`}, 'creator', now()) RETURNING id`; return [u, (await issueSession(u, { platform: 'android' } as never) as any).accessToken as string] }
  ;[user, token] = await mk(); [other, theirs] = await mk()
  video = (await sql<{ id: string }[]>`INSERT INTO videos (user_id, source_type, storage_path, status, duration_ms, title) VALUES (${user}, 'upload', 'raw/a.mp4', 'ready', 600000, 'V') RETURNING id`)[0].id
  clip = (await sql<{ id: string }[]>`INSERT INTO clips (video_id, title, start_ms, end_ms, status) VALUES (${video}, 'C', 10000, 40000, 'done') RETURNING id`)[0].id
})
after(async () => { if (!LOCAL) return; const sql = await q(); await sql`DELETE FROM jobs WHERE payload->>'clip_id' = ${clip}`; await sql`DELETE FROM clip_thumbnails WHERE clip_id = ${clip}`; await sql`DELETE FROM users WHERE id IN (${user}, ${other})`; await sql.end({ timeout: 2 }) })

const send = async (r: any, method: string, b?: unknown, as = token): Promise<{ status: number; body: any }> => {
  const res = await r[method](new NextRequest('http://localhost/x', { method, ...(b !== undefined && { body: b instanceof FormData ? b : JSON.stringify(b) }), headers: { authorization: `Bearer ${as}` } }), { params: Promise.resolve({ clipId: clip }) })
  return { status: res.status, body: await res.json() }
}
const cover = () => import('@/app/api/app/v1/clips/[clipId]/cover/route'), photo = () => import('@/app/api/app/v1/clips/[clipId]/cover/photo/route')
const jobs = async () => (await q())`SELECT payload FROM jobs WHERE type = 'thumbnail' AND payload->>'clip_id' = ${clip}`
const row = (word: string, font = 'Anton') => ({ words: [{ t: word, c: '#ffffff' }], size: 'big', font })
const plan = { from: 'ai', lang: 'native', text: { top: '', key: 'నవ్వు', bottom: '' }, question: null, number: null, designs: [{ name: 'A', back: { kind: 'color', colors: ['#111111', '#222222'], dark: 0 }, paint: { key: 'thumbs/c/set1/a.jpg', rows: [row('నవ్వు')], holder: 'none', zone: { cx: 50, cy: 70, w: 80, h: 20 } } }], art: { secret: 1 } }
const choice = { style: 100, photo: 0, texts: { t0r0: 'కొత్త మాట' }, sticker: null, custom: { 100: { o: { t0r0: { dx: 40, s: 1.2, font: 'Anton' } }, items: [] } } }

test('no captions: it says so and nothing is started; with them, pressed twice is one run', db, async () => {
  assert.equal((await send(await cover(), 'GET')).body.cover.status, 'none')
  const no = await send(await cover(), 'POST', { do: 'make' })
  assert.deepEqual([no.status, no.body.cover.status, (await jobs()).length], [200, 'no_words', 0], JSON.stringify(no.body))
  const sql = await q(), [{ id: t }] = await sql<{ id: string }[]>`INSERT INTO transcripts (video_id) VALUES (${video}) RETURNING id`
  await sql`INSERT INTO transcript_words (transcript_id, word, start_ms, end_ms) VALUES (${t}, 'నమస్కారం', 12000, 12400)`
  const two = await Promise.all([1, 2].map(async () => send(await cover(), 'POST', { do: 'make', lang: 'native' })))
  assert.deepEqual(two.map(r => [r.status, r.body.cover.status]), [[200, 'queued'], [200, 'queued']])
  assert.deepEqual((await jobs()).map(j => j.payload.lang), ['native'])
})

test('made: the covers with links and none of the worker’s own notes; what is changed is kept, but not onto another set', db, async () => {
  const sql = await q()
  await sql`UPDATE clip_thumbnails SET status = 'done', more = false, plan = ${sql.json(plan as never)}, photos = '[]', clip_start_ms = 10000, clip_end_ms = 40000 WHERE clip_id = ${clip}`
  await sql`UPDATE jobs SET status = 'done' WHERE payload->>'clip_id' = ${clip}`
  const { cover: c } = (await send(await cover(), 'GET')).body
  assert.deepEqual([c.status, c.set, c.lang.now, 'art' in c.plan, 'key' in c.plan.designs[0].paint], ['done', 'set1', 'native', false, false])
  assert.match(c.plan.designs[0].paint.url, /^http/)
  const kept = await send(await cover(), 'PATCH', { set: 'set1', choice })
  assert.deepEqual([kept.status, kept.body.ok], [200, true])
  // (the phone compares what is there later with this)
  assert.deepEqual((await send(await cover(), 'GET')).body.cover.choice, kept.body.choice)
  assert.deepEqual([kept.body.kept, (await send(await cover(), 'PATCH', { set: 'older', choice: { ...choice, texts: {} } })).body.kept], [true, false])
  const now = (await send(await cover(), 'GET')).body.cover.choice
  assert.deepEqual([now.texts.t0r0, now.custom[100].o.t0r0], ['కొత్త మాట', { dx: 40, s: 1.2, font: 'Anton' }])
  const l = await send(await cover(), 'POST', { do: 'language', lang: 'hybrid' })
  assert.deepEqual([l.status, l.body.cover.lang.pending], [200, 'hybrid'])
  assert.equal((await send(await cover(), 'POST', { do: 'downloaded', style: 100 })).status, 200)
})

test('somebody else gets in nowhere; a file that is no photo is refused', db, async () => {
  const form = (type: string) => { const f = new FormData(); f.append('file', new File(['not a picture'], 'a', { type })); return f }
  for (const r of [send(await cover(), 'GET', undefined, theirs), send(await cover(), 'POST', { do: 'make', again: true }, theirs), send(await cover(), 'POST', { do: 'language', lang: 'english' }, theirs),
    send(await cover(), 'POST', { do: 'downloaded', style: 100 }, theirs), send(await cover(), 'PATCH', { set: 'set1', choice: {} }, theirs), send(await photo(), 'POST', form('image/png'), theirs)]) assert.equal((await r).status, 404)
  assert.equal((await send(await photo(), 'POST', form('image/png'))).status, 400)
  assert.equal((await send(await photo(), 'POST', form('text/html'))).status, 400)
  assert.equal((await send(await cover(), 'GET')).body.cover.choice.texts.t0r0, 'కొత్త మాట')
})
