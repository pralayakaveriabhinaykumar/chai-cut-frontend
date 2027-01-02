import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import { NextRequest } from 'next/server'

// Clean up and Clean sound from the phone (plan 7.7). Needs a LOCAL Postgres, as security.test.ts
const LOCAL = /@(127\.0\.0\.1|localhost)[:/]/.test(process.env.DATABASE_URL ?? '') && !!process.env.AUTH_SECRET
const db = { skip: LOCAL ? false : 'needs a local database' }
/* eslint-disable @typescript-eslint/no-explicit-any */
let user = '', other = '', token = '', theirs = '', clip = ''
const q = async () => (await import('@/lib/db')).default
const CUT = { start_ms: 10000, end_ms: 20000 }

before(async () => {
  if (!LOCAL) return
  process.env.SOUND_ENHANCE = 'on'
  const sql = await q(), { issueSession } = await import('./tokens')
  await sql`ALTER TABLE clips ADD COLUMN IF NOT EXISTS clean_sound JSONB`
  const mk = async () => { const [{ id: u }] = await sql<{ id: string }[]>`INSERT INTO users (email, plan, "emailVerified") VALUES (${`snd-${crypto.randomUUID()}@x.test`}, 'creator', now()) RETURNING id`; return [u, (await issueSession(u, { platform: 'android' })).accessToken] }
  ;[user, token] = await mk(); [other, theirs] = await mk()
  const [{ id: video }] = await sql<{ id: string }[]>`INSERT INTO videos (user_id, source_type, storage_path, status, duration_ms, title) VALUES (${user}, 'upload', 'raw/a.mp4', 'ready', 600000, 'V') RETURNING id`
  clip = (await sql<{ id: string }[]>`INSERT INTO clips (video_id, title, start_ms, end_ms, status) VALUES (${video}, 'C', 10000, 20000, 'done') RETURNING id`)[0].id
})
after(async () => { if (!LOCAL) return; const sql = await q(); await sql`DELETE FROM jobs WHERE payload->>'clip_id' = ${clip}`; await sql`DELETE FROM users WHERE id IN (${user}, ${other})`; await sql.end({ timeout: 2 }) })

const send = async (r: any, method: string, b?: unknown, { as = token, key }: { as?: string; key?: string } = {}): Promise<{ status: number; body: any }> => {
  const res = await r[method](new NextRequest('http://localhost/x', { method, ...(b !== undefined && { body: JSON.stringify(b) }), headers: { authorization: `Bearer ${as}`, ...(key && { 'idempotency-key': key }) } }), { params: Promise.resolve({ clipId: clip }) })
  return { status: res.status, body: await res.json() }
}
const quiet = () => import('@/app/api/app/v1/clips/[clipId]/silences/route')
const sound = () => import('@/app/api/app/v1/clips/[clipId]/clean-sound/route')
const jobs = async (type: string) => (await (await q())`SELECT payload FROM jobs WHERE type = ${type} AND payload->>'clip_id' = ${clip}`).map(j => j.payload)

test('silences: looked for once at a time, then listed', db, async () => {
  const sql = await q()
  assert.equal((await send(await quiet(), 'GET')).body.status, 'none')
  const a = await send(await quiet(), 'POST', CUT); await send(await quiet(), 'POST', CUT)
  assert.deepEqual([a.status, a.body.status, (await jobs('detect_silence')).length], [200, 'queued', 1], JSON.stringify(a.body))
  await sql`UPDATE clip_silences SET status = 'done', ranges = ${sql.json([[11000, 12500]])} WHERE clip_id = ${clip}`
  assert.deepEqual((await send(await quiet(), 'GET')).body, { status: 'done', error: null, ranges: [[11000, 12500]], scan_start_ms: null, scan_end_ms: null })
})

test('clean sound: listened to, two presses are one job, another version, stop; the open edit can still be saved', db, async () => {
  const sql = await q(), { clipVersion } = await import('@/server/services/clipVersion'), edit = await import('@/app/api/app/v1/clips/[clipId]/edit/route')
  // (opened the first time, a clip gets its first part)
  const version = (await send(edit, 'GET')).body.version
  const heard = await send(await sound(), 'POST', { ...CUT, measure: true })
  assert.deepEqual([heard.status, heard.body.measure?.status], [200, 'queued'], JSON.stringify(heard.body))
  const press = { ...CUT, steps: ['noise'], strength: 'normal' }
  const [a, b] = await Promise.all([1, 2].map(async () => send(await sound(), 'POST', press, { key: 'clean-key-1' })))
  assert.deepEqual([a.status, b.status, a.body.run?.status, (await jobs('clean_sound')).filter(p => !p.measure).length], [200, 200, 'queued', 1], JSON.stringify([a, b]))
  const id = a.body.run.id, v = { id, key: `clips/${clip}/clean/${id}.m4a`, on: true, ...CUT, strength: 'normal', steps: ['noise'], said: ['Noise taken out'] }
  await sql`UPDATE clips SET clean_sound = clean_sound || ${sql.json({ run: null, sound: v, kept: [v], trail: [id], at: 1 })} WHERE id = ${clip}`
  const on = await send(await sound(), 'GET')
  assert.ok(on.body.sound.url.startsWith('http') && !('key' in on.body.sound), JSON.stringify(on.body))
  assert.deepEqual([(await send(await sound(), 'PATCH', { id: null })).body.sound, (await send(await sound(), 'PATCH', { id })).body.sound?.id], [null, id])
  assert.equal((await send(await sound(), 'PATCH', { at: 7 })).status, 409)
  // (the editor opens with it: learnt later, it would be a step of undo)
  assert.equal((await send(edit, 'GET')).body.cleanSound?.sound?.id, id)
  await send(await sound(), 'POST', { ...press, steps: ['echo'] }, { key: 'clean-key-2' })
  assert.deepEqual([(await send(await sound(), 'DELETE')).body.run, (await jobs('clean_sound')).filter(p => !p.measure && p.steps[0] === 'echo').length], [null, 0])
  assert.equal(await clipVersion(clip), version)
})

test('somebody else’s clip, a shape that fits nothing, the tool switched off', db, async () => {
  for (const [r, m, b] of [[quiet, 'GET'], [quiet, 'POST', CUT], [sound, 'GET'], [sound, 'POST', { ...CUT, measure: true }], [sound, 'PATCH', { at: 0 }], [sound, 'DELETE']] as const) assert.equal((await send(await r(), m, b, { as: theirs })).status, 404, m)
  for (const [r, m, b] of [[quiet, 'POST', {}], [sound, 'POST', { steps: ['noise'] }], [sound, 'POST', { ...CUT, steps: [] }], [sound, 'PATCH', { at: -1 }]] as const) assert.equal((await send(await r(), m, b)).status, 400, JSON.stringify(b))
  process.env.SOUND_ENHANCE = 'off'
  try { assert.equal((await send(await sound(), 'GET')).status, 404) } finally { process.env.SOUND_ENHANCE = 'on' }
})
