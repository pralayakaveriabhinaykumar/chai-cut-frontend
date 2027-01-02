import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import { NextRequest } from 'next/server'

// Photos, songs and the sound library from the phone (plan 7.2, 7.3). Needs a LOCAL Postgres, as security.test.ts. Storage is a stand-in
const LOCAL = /@(127\.0\.0\.1|localhost)[:/]/.test(process.env.DATABASE_URL ?? '') && !!process.env.AUTH_SECRET
const db = { skip: LOCAL ? false : 'needs a local database' }
/* eslint-disable @typescript-eslint/no-explicit-any */
const id = () => crypto.randomUUID()
let user = '', other = '', token = '', video = '', clip = ''
const kept: string[] = [], gone: string[] = []
const q = async () => (await import('@/lib/db')).default
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3])

before(async () => {
  if (!LOCAL) return
  const { r2 } = await import('@/lib/r2')
  ;(r2 as any).send = async (c: any) => {
    const name = c.constructor.name
    if (name === 'PutObjectCommand' || name === 'CopyObjectCommand') kept.push(c.input.Key)
    if (name.startsWith('DeleteObject')) gone.push(...(c.input.Delete?.Objects?.map((o: any) => o.Key) ?? [c.input.Key]))
    return name === 'ListObjectsV2Command' ? { Contents: kept.filter(k => k.startsWith(c.input.Prefix)).map(Key => ({ Key, LastModified: new Date() })) } : {}
  }
  const sql = await q(), { issueSession } = await import('./tokens')
  const mk = async () => (await sql<{ id: string }[]>`INSERT INTO users (email, plan, "emailVerified") VALUES (${`med-${id()}@x.test`}, 'creator', now()) RETURNING id`)[0].id
  user = await mk(); other = await mk(); token = (await issueSession(user, { platform: 'android' })).accessToken
  ;[{ id: video }] = await sql<{ id: string }[]>`INSERT INTO videos (user_id, source_type, storage_path, status, duration_ms, title) VALUES (${user}, 'upload', 'raw/a.mp4', 'ready', 600000, 'V') RETURNING id`
  ;[{ id: clip }] = await sql<{ id: string }[]>`INSERT INTO clips (video_id, title, start_ms, end_ms, status) VALUES (${video}, 'C', 10000, 40000, 'done') RETURNING id`
})
after(async () => { if (!LOCAL) return; const sql = await q(); await sql`DELETE FROM users WHERE id IN (${user}, ${other})`; await sql.end({ timeout: 2 }) })

const send = async (r: any, method: string, b?: unknown, params: object = {}): Promise<{ status: number; body: any }> => {
  const res = await r[method](new NextRequest('http://localhost/x', { method, ...(b !== undefined && { body: b instanceof FormData ? b : JSON.stringify(b) }), headers: { authorization: `Bearer ${token}` } }), { params: Promise.resolve(params) })
  return { status: res.status, body: await res.json() }
}
const media = () => import('@/app/api/app/v1/media/route'), library = () => import('@/app/api/app/v1/media/sounds/route')
const form = (kind: string, bytes: Uint8Array, name: string, type: string) => { const f = new FormData(); f.append('kind', kind); f.append('file', new File([bytes as never], name, { type })); return f }

test('a photo and a song go into their own folders, are listed, and can be deleted', db, async () => {
  const photo = await send(await media(), 'POST', form('image', PNG, 'Shop front.heic', 'image/heic'))
  assert.equal(photo.status, 200, JSON.stringify(photo.body))
  assert.match(photo.body.item.id, new RegExp(`^overlays/${user}/.*Shop-front\\.png$`)) // (named for what it is, not for what it was called)
  const song = await send(await media(), 'POST', form('audio', new Uint8Array([1, 2, 3]), 'Song.mp3', 'audio/mpeg'))
  assert.match(song.body.item.id, new RegExp(`^audio/${user}/.*Song\\.mp3$`))
  assert.deepEqual((await send(await media(), 'GET')).body.items.map((i: any) => i.kind).sort(), ['audio', 'image'])
  assert.equal((await send(await media(), 'DELETE', { kind: 'image', id: photo.body.item.id })).status, 200)
  assert.deepEqual(gone, [photo.body.item.id])
})

test('what the export can’t draw, no kind, nothing in it, somebody else’s file: refused, nothing stored or deleted', db, async () => {
  const n = kept.length, d = gone.length
  for (const f of [form('image', new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112, 104, 101, 105, 99]), 'a.jpg', 'image/jpeg'), form('video', PNG, 'a.png', 'image/png'), form('image', new Uint8Array(), 'a.png', 'image/png'), new FormData()]) assert.equal((await send(await media(), 'POST', f)).status, 400)
  for (const p of [`overlays/${other}/a.png`, `overlays/${user}/../${other}/a.png`]) assert.equal((await send(await media(), 'DELETE', { kind: 'image', id: p })).status, 404)
  assert.deepEqual([kept.length, gone.length], [n, d])
})

test('the sound library: each can be listened to; one picked twice is one file of theirs', db, async () => {
  const { sounds } = (await send(await library(), 'GET')).body
  assert.ok(sounds.length > 10 && sounds.every((s: any) => /^https?:\/\//.test(s.url)))
  const a = await send(await library(), 'POST', { id: sounds[0].id }), b = await send(await library(), 'POST', { id: sounds[0].id })
  assert.deepEqual([a.status, a.body.item.id.startsWith(`audio/${user}/`), b.body.item.id], [200, true, a.body.item.id])
  assert.equal((await send(await library(), 'POST', { id: '../secret' })).status, 404)
})

test('a clip can’t be saved with somebody else’s file in it; one it already had is fine', db, async () => {
  const edit = await import('@/app/api/app/v1/clips/[clipId]/edit/route'), sql = await q()
  const open = async () => (await send(edit, 'GET', undefined, { clipId: clip })).body
  const save = async (path: string, tid: string) => {
    const o = await open()
    return send(edit, 'POST', {
      base: o.version, segments: o.segments, textOverlays: [], transitions: [], overlays: [], captionStyle: {}, layers: null,
      audioTracks: [{ id: tid, start_ms: 0, storage_path: path, volume: 0.5, duck_under_speech: true }],
    }, { clipId: clip })
  }
  const bad = await save(`audio/${other}/x.mp3`, id())
  assert.deepEqual([bad.status, /isn’t yours/.test(bad.body.error)], [400, true], JSON.stringify(bad.body))
  assert.equal((await sql`SELECT 1 FROM audio_tracks WHERE clip_id = ${clip}`).length, 0)
  const good = await save(`audio/${user}/x.mp3`, id())
  assert.equal(good.status, 200, JSON.stringify(good.body))
  const [t] = await sql<{ id: string }[]>`UPDATE audio_tracks SET storage_path = 'sounds/old.mp3' WHERE clip_id = ${clip} RETURNING id`
  assert.equal((await save('sounds/old.mp3', t.id)).status, 200)
})

test('Undo after a save: a shared kit’s logo, and a picture drawn for a clip of theirs, can come back; nobody else’s can', db, async () => {
  const edit = await import('@/app/api/app/v1/clips/[clipId]/edit/route'), sql = await q(), { createBrandKit } = await import('@/server/services/brandKits')
  const save = async (o: object) => {
    const now = (await send(edit, 'GET', undefined, { clipId: clip })).body
    return (await send(edit, 'POST', { base: now.version, segments: now.segments, textOverlays: [], audioTracks: [], transitions: [], captionStyle: {}, layers: null, overlays: [{ id: id(), type: 'image', x: 0, y: 0, w: .2, h: .2, start_ms: 0, end_ms: 1000, z_index: 1, ...o }] }, { clipId: clip })).status
  }
  await sql`UPDATE users SET plan = 'creator' WHERE id = ${other}`
  const logo = `brand/${other}/logo.png`, kit = await createBrandKit(other, { name: 'K', data: { logo: { path: logo } } })
  assert.equal(await save({ storage_path: logo }), 400)
  await (await import('@/server/services/brandKits')).listKitShares(other, kit.id)
  await sql`INSERT INTO brand_kit_shares (kit_id, user_id) VALUES (${kit.id}, ${user})`
  const shared = (await (await import('@/server/services/brandKits')).listBrandKits(user)).kits.length
  assert.equal(shared, 1)
  assert.deepEqual([await save({ storage_path: logo }), await save({ storage_path: `brand/${other}/private.png` })], [200, 400])
  const drawn = (key: string) => save({ storage_path: null, graphic: { spec: { bg_image: { r2: key } } } })
  assert.deepEqual([await drawn(`graphics/${clip}/a.png`), await drawn(`graphics/${id()}/a.png`), await drawn(`overlays/${other}/a.png`), await drawn(`graphics/${clip}/../${other}/a.png`)], [200, 400, 400, 400])
})

test('a song with dots in its name is a song like any other', db, async () => {
  const song = (await send(await media(), 'POST', form('audio', new Uint8Array([1, 2, 3]), 'Wait for it....mp3', 'audio/mpeg'))).body.item.id
  assert.match(song, /Wait-for-it\.mp3$/)
  assert.equal((await send(await media(), 'DELETE', { kind: 'audio', id: song })).status, 200)
})

test('a template’s pictures: an icon, a photo cut round, a kit’s logo only for who can use the kit', db, async () => {
  const sharp = (await import('sharp')).default, { r2 } = await import('@/lib/r2'), was = (r2 as any).send
  const real = await sharp({ create: { width: 40, height: 20, channels: 3, background: '#c8ff00' } }).png().toBuffer()
  ;(r2 as any).send = async (c: any) => (c.constructor.name === 'GetObjectCommand' ? { Body: { transformToByteArray: async () => new Uint8Array(real) } } : was(c))
  const t = await import('@/app/api/app/v1/media/template/route'), sql = await q()
  const kit = async (who: string) => (await sql<{ id: string }[]>`INSERT INTO brand_kits (user_id, name, data) VALUES (${who}, 'K', ${sql.json({ logo: { path: `brand/${who}/l.png` } })}) RETURNING id`)[0].id
  const mine = await kit(user), theirs = await kit(other)
  try {
    assert.equal((await send(t, 'POST', { icon: 'youtube' })).body.path, 'templates/icons/youtube-v1.png')
    assert.equal((await send(t, 'POST', { icon: '../x' })).status, 400)
    const photo = await send(t, 'POST', form('image', new Uint8Array(real), 'Me.png', 'image/png'))
    assert.match(photo.body.path, new RegExp(`^overlays/${user}/`), JSON.stringify(photo.body))
    const n = kept.length
    for (const bytes of [PNG, new Uint8Array([1, 2, 3])]) assert.equal((await send(t, 'POST', form('image', bytes, 'Me.png', 'image/png'))).status, 400)
    assert.equal((await send(t, 'POST', { kit: theirs })).status, 404)
    assert.equal(kept.length, n)
    assert.match((await send(t, 'POST', { kit: mine })).body.path, new RegExp(`^overlays/${user}/`))
  } finally { (r2 as any).send = was; await sql`DELETE FROM brand_kits WHERE id IN (${mine}, ${theirs})` }
})
