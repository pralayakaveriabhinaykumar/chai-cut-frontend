import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import { NextRequest } from 'next/server'

// AI B-roll from the phone (plan 7.8). Needs a LOCAL Postgres, as security.test.ts
const LOCAL = /@(127\.0\.0\.1|localhost)[:/]/.test(process.env.DATABASE_URL ?? '') && !!process.env.AUTH_SECRET
const db = { skip: LOCAL ? false : 'needs a local database' }
/* eslint-disable @typescript-eslint/no-explicit-any */
let user = '', other = '', token = '', theirs = '', clip = '', picture = '', searched: string[] = []
const q = async () => (await import('@/lib/db')).default, real = globalThis.fetch

before(async () => {
  if (!LOCAL) return
  Object.assign(process.env, { PIXABAY_API_KEY: 'x', PEXELS_API_KEY: 'x', COVERR_API_KEY: 'x' })
  const json = (x: unknown) => new Response(JSON.stringify(x), { headers: { 'content-type': 'application/json' } })
  globalThis.fetch = (async (u: any, i: any) => {
    const host = new URL(String(u?.url ?? u)).hostname; searched.push(host)
    if (/coverr/.test(host)) return json({ hits: [{ id: 'c1', title: 'City at night', max_width: 1920, max_height: 1080, duration: 9, urls: { mp4: 'https://cdn.coverr.co/a.mp4', mp4_preview: 'https://cdn.coverr.co/p.mp4', mp4_download: 'https://cdn.coverr.co/d.mp4' }, thumbnail: 'https://cdn.coverr.co/t.jpg', poster: 'https://cdn.coverr.co/t.jpg' }] })
    if (/wiki|unsplash|pixabay|pexels/.test(host)) return json({})
    return real(u, i)
  }) as never
  const sql = await q(), { issueSession } = await import('./tokens')
  await sql`CREATE TABLE IF NOT EXISTS ai_broll_remakes (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), clip_id UUID, user_id UUID, part_id TEXT, shot JSONB, note TEXT, kind TEXT, status TEXT NOT NULL DEFAULT 'queued', video_id UUID, prompt TEXT, user_message TEXT, result JSONB, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`
  const mk = async () => { const [{ id: u }] = await sql<{ id: string }[]>`INSERT INTO users (email, plan, "emailVerified") VALUES (${`brl-${crypto.randomUUID()}@x.test`}, 'creator', now()) RETURNING id`; return [u, (await issueSession(u, { platform: 'android' })).accessToken] }
  ;[user, token] = await mk(); [other, theirs] = await mk()
  const video = async (u: string, role = 'project') => (await sql<{ id: string }[]>`INSERT INTO videos (user_id, source_type, storage_path, status, duration_ms, title, role) VALUES (${u}, 'upload', ${`raw/${u}/a.mp4`}, 'ready', 600000, 'V', ${role}) RETURNING id`)[0].id
  const main = await video(user); picture = await video(user, 'asset')
  clip = (await sql<{ id: string }[]>`INSERT INTO clips (video_id, title, start_ms, end_ms, status) VALUES (${main}, 'C', 10000, 40000, 'done') RETURNING id`)[0].id
})
after(async () => { globalThis.fetch = real; if (!LOCAL) return; const sql = await q(); await sql`DELETE FROM jobs WHERE payload->>'clip_id' = ${clip}`; await sql`DELETE FROM ai_broll_remakes WHERE clip_id = ${clip}`; await sql`DELETE FROM users WHERE id IN (${user}, ${other})`; await sql.end({ timeout: 2 }) })

const send = async (r: any, method: string, b?: unknown, { as = token, at = '' } = {}): Promise<{ status: number; body: any }> => {
  const res = await r[method](new NextRequest(`http://localhost/x${at}`, { method, ...(b !== undefined && { body: JSON.stringify(b) }), headers: { authorization: `Bearer ${as}` } }), { params: Promise.resolve({ clipId: clip }) })
  return { status: res.status, body: await res.json() }
}
const all = () => import('@/app/api/app/v1/clips/[clipId]/brolls/route'), stock = () => import('@/app/api/app/v1/clips/[clipId]/brolls/stock/route')
const file = () => import('@/app/api/app/v1/clips/[clipId]/brolls/file/route'), remake = () => import('@/app/api/app/v1/clips/[clipId]/brolls/remake/route'), feedback = () => import('@/app/api/app/v1/clips/[clipId]/brolls/feedback/route')

test('more pictures for a moment: never from Pixabay or Pexels, though the website has their keys', db, async () => {
  searched = []
  const a = await send(await stock(), 'POST', { queries: ['city night'] })
  assert.equal(a.status, 200, JSON.stringify(a.body))
  assert.ok(searched.some(h => /coverr/.test(h)), searched.join())
  assert.deepEqual(searched.filter(h => /pixabay|pexels/.test(h)), [])
  for (const ref of ['pixabay:12', 'pexels:12']) assert.equal((await send(await file(), 'POST', { ref, url: 'https://cdn.pixabay.com/a.mp4' })).status, 400)
  // (nor under another library's name)
  for (const url of ['https://cdn.pixabay.com/a.mp4', 'https://coverr.co.pixabay.com/a.mp4']) assert.equal((await send(await file(), 'POST', { ref: 'coverr:abc', url })).status, 400)
  assert.deepEqual(searched.filter(h => /pixabay|pexels/.test(h)), [])
})

test('an AI picture of theirs is a file for the clip; somebody else’s is not', db, async () => {
  const a = await send(await file(), 'POST', { ref: `ai:${picture}` })
  assert.deepEqual([a.status, a.body.item?.kind, a.body.item?.id], [200, 'video', picture], JSON.stringify(a.body))
  const sql = await q(), [{ id }] = await sql<{ id: string }[]>`INSERT INTO videos (user_id, source_type, storage_path, status) VALUES (${other}, 'upload', 'raw/o.mp4', 'ready') RETURNING id`
  assert.equal((await send(await file(), 'POST', { ref: `ai:${id}` })).status, 404)
})

test('a new AI picture: one at a time for a shot, then how it is going; a real place is never made up', db, async () => {
  process.env.NEXT_PUBLIC_AI_BROLL = 'on'
  const sql = await q(), ask = { part: 's-12000', shot: { said: 'I was alone at night', length_ms: 2500 }, note: 'older' }
  const a = await send(await remake(), 'POST', ask)
  assert.equal(a.status, 200, JSON.stringify(a.body))
  assert.equal((await send(await remake(), 'POST', ask)).status, 409)
  assert.equal((await sql`SELECT 1 FROM jobs WHERE type = 'ai_broll_shot' AND payload->>'clip_id' = ${clip}`).length, 1)
  await sql`UPDATE ai_broll_remakes SET status = 'done', video_id = ${picture}, prompt = 'a man' WHERE id = ${a.body.id}`
  assert.deepEqual((await send(await remake(), 'GET', undefined, { at: `?id=${a.body.id}` })).body, { status: 'done', videoId: picture, prompt: 'a man', message: null })
  assert.equal((await send(await remake(), 'POST', { ...ask, part: 'x', shot: { said: 'Charminar', shot_kind: 'named_place' } })).status, 400)
  assert.equal((await send(await remake(), 'POST', { ...ask, part: 'y', shot: { said: 'the city at night', photo: 'Charminar' } })).status, 400)
})

test('why one was taken out is kept; what was left out is listed; nobody else gets in', db, async () => {
  const sql = await q(), why = { action: 'remove', reason: 'looks_fake', shot: { said: 'x', start_ms: 12000 } }
  assert.deepEqual((await send(await feedback(), 'POST', why)).body, { ok: true })
  assert.equal((await sql`SELECT reason FROM broll_feedback WHERE clip_id = ${clip}`)[0].reason, 'looks_fake')
  assert.deepEqual((await send(await all(), 'GET')).body, { dropped: [] })
  const words = [{ word: 'hi', start_ms: 10000, end_ms: 10500 }]
  const shut = [send(await all(), 'GET', undefined, { as: theirs }), send(await all(), 'POST', { words, start_ms: 10000, end_ms: 20000 }, { as: theirs }), send(await stock(), 'POST', { queries: ['a'] }, { as: theirs }), send(await file(), 'POST', { ref: `ai:${picture}` }, { as: theirs }), send(await remake(), 'POST', { part: 'a', shot: { said: 'x' } }, { as: theirs }), send(await feedback(), 'POST', why, { as: theirs })]
  assert.deepEqual((await Promise.all(shut)).map(r => r.status), [404, 404, 404, 404, 404, 404])
})
