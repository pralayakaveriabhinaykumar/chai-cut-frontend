import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import { NextRequest } from 'next/server'

// The Hook tool from the phone (plan 7.9). Needs a LOCAL Postgres, as security.test.ts
const LOCAL = /@(127\.0\.0\.1|localhost)[:/]/.test(process.env.DATABASE_URL ?? '') && !!process.env.AUTH_SECRET
const db = { skip: LOCAL ? false : 'needs a local database' }
/* eslint-disable @typescript-eslint/no-explicit-any */
let user = '', other = '', token = '', theirs = '', clip = ''
const q = async () => (await import('@/lib/db')).default
let video = ''

before(async () => {
  if (!LOCAL) return
  process.env.HOOKS = 'on'; delete process.env.HOOK_BURST
  const sql = await q(), { issueSession } = await import('./tokens')
  const mk = async () => { const [{ id: u }] = await sql<{ id: string }[]>`INSERT INTO users (email, plan, "emailVerified") VALUES (${`snd-${crypto.randomUUID()}@x.test`}, 'creator', now()) RETURNING id`; return [u, (await issueSession(u, { platform: 'android' })).accessToken] }
  ;[user, token] = await mk(); [other, theirs] = await mk()
  video = (await sql<{ id: string }[]>`INSERT INTO videos (user_id, source_type, storage_path, status, duration_ms, title) VALUES (${user}, 'upload', 'raw/a.mp4', 'ready', 600000, 'V') RETURNING id`)[0].id
  clip = (await sql<{ id: string }[]>`INSERT INTO clips (video_id, title, start_ms, end_ms, status) VALUES (${video}, 'C', 10000, 40000, 'done') RETURNING id`)[0].id
})
after(async () => { if (!LOCAL) return; const sql = await q(); await sql`DELETE FROM jobs WHERE payload->>'clip_id' = ${clip}`; await sql`DELETE FROM users WHERE id IN (${user}, ${other})`; await sql.end({ timeout: 2 }) })

const send = async (r: any, method: string, b?: unknown, { as = token, key }: { as?: string; key?: string } = {}): Promise<{ status: number; body: any }> => {
  const res = await r[method](new NextRequest('http://localhost/x', { method, ...(b !== undefined && { body: JSON.stringify(b) }), headers: { authorization: `Bearer ${as}`, ...(key && { 'idempotency-key': key }) } }), { params: Promise.resolve({ clipId: clip }) })
  return { status: res.status, body: await res.json() }
}
const hook = () => import('@/app/api/app/v1/clips/[clipId]/hook/route')
const edit = () => import('@/app/api/app/v1/clips/[clipId]/edit/route')
const rows = async () => (await q())`SELECT id, kind, status, mood, sfx_off FROM clip_hooks WHERE clip_id = ${clip} ORDER BY created_at`
const plan = { mood: 'funny', plan: { pieces: [[12, 15]] } }, FX = () => `hooks/${user}/${clip}/h_fx0.wav`
/** The worker's part: the newest hook made into a video */
async function made(more: { plan?: object; choices?: object[] } = {}) {
  const sql = await q()
  const [{ id: v }] = await sql<{ id: string }[]>`INSERT INTO videos (user_id, source_type, storage_path, status, duration_ms, title, role, hook_for_clip) VALUES (${user}, 'upload', ${`hooks/${user}/${clip}/h.mp4`}, 'ready', 3000, 'Hook', 'asset', ${clip}) RETURNING id`
  const sounds = [{ slot: 0, name: 'boom', at_ms: 200, ms: 900, storage_path: FX(), lufs: -20 }], transition = { kind: 'flash', ms: 300 }
  await sql`UPDATE clip_hooks SET status = 'ready', mood = coalesce(mood, 'funny'), hook_video_id = ${v}, transition = ${sql.json(transition)}, title = ${sql.json({ text: 'నవ్వు', roman: 'Navvu' })},
    plan = ${sql.json((more.plan ?? plan) as never)}, choices = ${sql.json((more.choices ?? [{ mood: 'story', plan: { pieces: [[20, 23]] } }]) as never)}, looks = ${sql.json([{ look: 'pop', video_id: v, duration_ms: 3000, transition, sounds }])}
    WHERE clip_id = ${clip} AND status = 'queued'`
  return v
}

test('a clip with no captions is told to get them; with them, a double tap makes one hook', db, async () => {
  const sql = await q()
  assert.deepEqual((await send(await hook(), 'GET')).body, { enabled: true, hooks: [], prices: { make: 3, redo: 1 }, captions: 'none', min_ms: 15000, silent_ok: false })
  const no = await send(await hook(), 'POST', { do: 'make', pay: true })
  assert.deepEqual([no.status, no.body.error], [409, 'Get captions first. The hook needs them.'])
  const [{ id: t }] = await sql<{ id: string }[]>`INSERT INTO transcripts (video_id) VALUES (${video}) RETURNING id`
  await sql`INSERT INTO transcript_words (transcript_id, word, start_ms, end_ms) VALUES (${t}, 'hello', 12000, 12400)`
  const [a, b] = await Promise.all([1, 2].map(async () => send(await hook(), 'POST', { do: 'make', pay: true, sfx: false }, { key: 'hook-key-1' })))
  assert.deepEqual([a.status, b.status, a.body.hooks.length, a.body.hooks[0].status], [200, 200, 1, 'queued'], JSON.stringify([a, b]))
  assert.deepEqual((await rows()).map(r => [r.kind, r.sfx_off]), [['make', true]])
})

test('a hook that is ready: its looks, sounds and title with links; the clip opens knowing it, and is saved with it', db, async () => {
  const v = await made(), { body: s } = await send(await hook(), 'GET'), [h] = s.hooks
  assert.deepEqual([h.status, h.hook_video_id, h.choices_left, h.moods, h.stale, h.title.roman, h.looks[0].sounds[0].name], ['ready', v, 1, ['funny', 'story'], false, 'Navvu', 'boom'])
  assert.ok(h.url.startsWith('http') && h.looks[0].sounds[0].url.startsWith('http') && !('created_at' in h))
  const open = (await send(await edit(), 'GET')).body
  assert.equal(open.tools.hook, true)
  const box = { id: crypto.randomUUID(), slot_index: 0, source_video_id: v, source_offset_ms: 0, keyframes: [{ t_ms: 0, x: 0, y: 0, w: 1, h: 1 }] }, track = { id: crypto.randomUUID(), storage_path: FX(), start_ms: 200, end_ms: 1100, offset_ms: 0, volume: 1, duck_under_speech: false, fade_in: false, fade_out: false }
  const first = { ...open.segments[0], keyframes: undefined, crop_boxes: open.segments[0].crop_boxes.map((b: any) => ({ ...b, keyframes: b.box_keyframes })), start_ms: 3000, end_ms: 33000, sort_order: 1 }
  const saved = await send(await edit(), 'POST', { base: open.version, segments: [{ id: crypto.randomUUID(), layout: 'vertical', start_ms: 0, end_ms: 3000, sort_order: 0, crop_boxes: [box] }, first], overlays: [], textOverlays: [], audioTracks: [track], transitions: [],
    captionStyle: {}, trims: [], range: [10000, 40000], removeFillers: false, originalSound: { volume: 1, muted: false }, brand: null, layers: null }, { key: 'save-hook-1' })
  assert.equal(saved.status, 200, JSON.stringify(saved.body))
  const back = (await send(await edit(), 'GET')).body
  assert.ok(back.media[v].url.startsWith('http') && back.musicUrls[track.id].startsWith('http'), JSON.stringify([back.media, back.musicUrls]))
})

test('the same press again after its hook was made (the answer was lost): no second one', db, async () => {
  const before = (await rows()).length
  assert.equal((await send(await hook(), 'POST', { do: 'make', pay: true, sfx: false }, { key: 'hook-key-1' })).status, 200)
  assert.equal((await rows()).length, before)
})

test('another, another style, one not in the clip; each once', db, async () => {
  assert.deepEqual([(await send(await hook(), 'POST', { do: 'style', mood: 'mass', pay: true })).status, (await rows()).length], [409, 1])
  await Promise.all([1, 2].map(async () => send(await hook(), 'POST', { do: 'another', pay: true })))
  assert.deepEqual((await rows()).map(r => [r.kind, r.mood]), [['make', 'funny'], ['another', 'story']])
  await made({ plan: { mood: 'story', plan: { pieces: [[20, 23]] } }, choices: [plan] })
  assert.equal((await send(await hook(), 'POST', { do: 'style', mood: 'funny', pay: true })).body.hooks[0].status, 'queued')
  assert.deepEqual((await rows()).map(r => r.kind), ['make', 'another', 'restyle'])
})

test('not paid for without the price having been agreed to', db, async () => {
  const sql = await q(), was = process.env.CREDITS_MODE
  await sql`DELETE FROM clip_hooks WHERE clip_id = ${clip}`
  process.env.CREDITS_MODE = 'on'
  try {
    const a = await send(await hook(), 'POST', { do: 'make' })
    assert.deepEqual([a.status, a.body.code, (await rows()).length], [402, 'hook_cost', 0], JSON.stringify(a.body))
  } finally { process.env.CREDITS_MODE = was }
})

test('somebody else’s clip, a shape that fits nothing, the tool switched off', db, async () => {
  for (const [m, b] of [['GET'], ['POST', { do: 'make', pay: true }]] as const) assert.equal((await send(await hook(), m, b, { as: theirs })).status, 404)
  for (const b of [{}, { do: 'sing' }, { do: 'make', pay: 'yes' }]) assert.equal((await send(await hook(), 'POST', b)).status, 400, JSON.stringify(b))
  assert.equal((await rows()).length, 0)
  process.env.HOOKS = 'off'
  try { assert.deepEqual([(await send(await hook(), 'GET')).status, (await send(await hook(), 'POST', { do: 'make', pay: true })).status, (await send(await edit(), 'GET')).body.tools.hook], [404, 404, false]) } finally { process.env.HOOKS = 'on' }
})
