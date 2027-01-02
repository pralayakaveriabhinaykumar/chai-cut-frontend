import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import { NextRequest } from 'next/server'

// The phone's editor reads and saves a clip (plan 5.2). Needs a LOCAL Postgres, as security.test.ts
const LOCAL = /@(127\.0\.0\.1|localhost)[:/]/.test(process.env.DATABASE_URL ?? '') && !!process.env.AUTH_SECRET
const db = { skip: LOCAL ? false : 'needs a local database' }
const id = () => crypto.randomUUID()
/* eslint-disable @typescript-eslint/no-explicit-any */
let user = '', token = '', video = '', broll = '', clip = '', part = '', over = ''

before(async () => {
  if (!LOCAL) return
  const sql = (await import('@/lib/db')).default
  const { issueSession } = await import('./tokens')
  ;[{ id: user }] = await sql<{ id: string }[]>`INSERT INTO users (email, plan, "emailVerified") VALUES (${`edit-${id()}@x.test`}, 'creator', now()) RETURNING id`
  token = (await issueSession(user, { platform: 'android' })).accessToken
  const mk = async (key: string) => (await sql<{ id: string }[]>`INSERT INTO videos (user_id, source_type, storage_path, status, duration_ms, title) VALUES (${user}, 'upload', ${key}, 'ready', 600000, 'V') RETURNING id`)[0].id
  video = await mk('raw/a.mp4'); broll = await mk('raw/b.mp4')
  ;[{ id: clip }] = await sql<{ id: string }[]>`INSERT INTO clips (video_id, title, start_ms, end_ms, status) VALUES (${video}, 'C', 10000, 40000, 'done') RETURNING id`
  // A clip as the website saves one: a split, a camera move, B-roll on its own row with the editor's note, captions, text, a song, a photo
  const { saveClip } = await import('@/server/services/clips')
  part = id(); over = id()
  const box = (extra: object) => ({ id: id(), slot_index: 0, keyframes: [], ...extra })
  await saveClip(user, clip, {
    segments: [
      { id: part, start_ms: 0, end_ms: 12000, layout: 'vertical', sort_order: 0, crop_boxes: [box({ keyframes: [{ t_ms: 0, x: .1, y: 0, w: .3, h: 1 }, { t_ms: 3000, x: .4, y: 0, w: .3, h: 1 }] })] },
      { id: over, start_ms: 12000, end_ms: 16000, layout: 'vertical', sort_order: 1, crop_boxes: [box({ source_video_id: broll, source_offset_ms: 2000 })] },
      { id: id(), start_ms: 16000, end_ms: 30000, layout: 'vertical', sort_order: 2, speed: 1, crop_boxes: [box({})] },
    ],
    captionStyle: { enabled: true, font: 'Inter', size: 40, color: '#ffffff' }, filters: { brightness: 100, contrast: 100, saturation: 100 },
    textOverlays: [{ id: id(), text: 'Hello 😀', start_ms: 0, end_ms: 2000, x: .5, y: .2, font: 'Inter', size: 40, color: '#fff' }],
    audioTracks: [{ id: id(), storage_path: 'audio/x.mp3', start_ms: 0, volume: .3, duck_under_speech: true }],
    transitions: [{ id: id(), after_segment_id: part, type: 'fade', duration_ms: 400 }],
    overlays: [{ id: id(), type: 'image', storage_path: 'overlays/p.png', x: .1, y: .1, w: .2, h: .2, start_ms: 0, end_ms: 3000, z_index: 1 }],
    layers: { v: 1, rows: [over], cut: [], parts: [{ id: over, note: 'only the website knows this' }] }, trims: [], range: [10000, 40000],
  } as never)
})
after(async () => {
  if (!LOCAL) return
  const sql = (await import('@/lib/db')).default
  await sql`DELETE FROM users WHERE id = ${user}`
  await sql.end({ timeout: 2 })
})

const call = async (method: 'GET' | 'POST', b?: unknown, key?: string, at = clip): Promise<{ status: number; body: any }> => {
  const r = (await import('@/app/api/app/v1/clips/[clipId]/edit/route'))[method]
  const res = await r(new NextRequest('http://localhost/x', { method, ...(b !== undefined && { body: JSON.stringify(b) }), headers: { authorization: `Bearer ${token}`, ...(key && { 'idempotency-key': key }) } }), { params: Promise.resolve({ clipId: at }) })
  return { status: res.status, body: await res.json() }
}
/** What the app sends back for what it read, before any change */
const same = (r: any) => ({
  base: r.version, segments: r.segments.map((s: any) => ({ ...s, crop_boxes: s.crop_boxes.map(({ box_keyframes, ...b }: any) => ({ ...b, keyframes: box_keyframes })) })),
  captionStyle: r.captionStyle, textOverlays: r.textOverlays, audioTracks: r.audioTracks, transitions: r.transitions, overlays: r.overlays,
  layers: r.clip.layers, trims: r.clip.trims, range: r.clip.range, removeFillers: r.clip.removeFillers, originalSound: r.clip.originalSound, brand: r.clip.brand,
})
const plain = (r: any) => { const { version: _, ...x } = structuredClone(r); return JSON.parse(JSON.stringify(x, (k, v) => (/url$/i.test(k) || k === 'musicUrls' || k === 'editedSinceExport' || k === 'opened' || k === 'end' || (k === 'id' && false) ? undefined : v))) }

test('read and saved back with no change: everything as it was, nothing lost, the same version', db, async () => {
  const a = await call('GET'); assert.equal(a.status, 200, JSON.stringify(a.body))
  assert.deepEqual([a.body.segments.length, Object.keys(a.body.media), a.body.segments[0].crop_boxes[0].box_keyframes.length], [3, [broll], 2])
  const s = await call('POST', same(a.body)); assert.equal(s.status, 200, JSON.stringify(s.body))
  const b = await call('GET')
  const noKeyIds = (x: any) => { x.segments.forEach((g: any) => g.crop_boxes.forEach((c: any) => c.box_keyframes.forEach((k: any) => delete k.id))); return x }
  assert.deepEqual(noKeyIds(plain(b.body)), noKeyIds(plain(a.body)))
  assert.deepEqual([b.body.version, s.body.version, b.body.clip.layers.parts[0].note], [a.body.version, a.body.version, 'only the website knows this'])
})

test('a split and a trim on the phone: saved, the B-roll and its note stay', db, async () => {
  const e = same((await call('GET')).body), first = e.segments[0], cut = { ...structuredClone(first), id: id(), start_ms: 5000, sort_order: .5 }
  cut.crop_boxes[0].id = id(); first.end_ms = 5000; e.segments[2].end_ms = 29000
  e.segments.splice(1, 0, cut); e.transitions[0].after_segment_id = cut.id
  assert.equal((await call('POST', e)).status, 200)
  const r = (await call('GET')).body
  assert.deepEqual(r.segments.map((s: any) => [s.start_ms, s.end_ms]), [[0, 5000], [5000, 12000], [12000, 16000], [16000, 29000]])
  assert.deepEqual([r.segments[2].id, r.segments[2].crop_boxes[0].source_video_id, r.clip.layers.rows], [over, broll, [over]])
})

test('changed meanwhile by the website, a job or another phone: refused, and nothing of it is written', db, async () => {
  const sql = (await import('@/lib/db')).default
  const a = (await call('GET')).body
  const writers: [string, () => Promise<unknown>][] = [
    ['a text', () => sql`UPDATE text_overlays SET text = text || '!' WHERE clip_id = ${clip}`],
    ['a box', () => sql`UPDATE crop_boxes SET muted = NOT COALESCE(muted, false) WHERE segment_id = ${part}`],
    ['a camera move', () => sql`UPDATE box_keyframes SET x = x + 0.01 WHERE box_id IN (SELECT id FROM crop_boxes WHERE segment_id = ${part})`],
    ['the clip’s place', () => sql`UPDATE clips SET end_ms = end_ms + 1 WHERE id = ${clip}`],
    ['its brand', () => sql`UPDATE clips SET brand = ${sql.json({ kit_id: id(), n: Math.random() })} WHERE id = ${clip}`],
    ['a caption style', () => sql`UPDATE caption_styles SET size = size + 1 WHERE clip_id = ${clip}`],
  ]
  let was = a.version
  for (const [what, write] of writers) {
    await write()
    const old = { ...same(a), base: was, textOverlays: [] }
    const r = await call('POST', old)
    assert.deepEqual([what, r.status, r.body.code], [what, 409, 'newer'])
    const now = (await call('GET')).body
    assert.notEqual(now.version, was); assert.equal(now.textOverlays.length, 1)
    was = now.version
  }
  await sql`UPDATE clips SET brand = NULL WHERE id = ${clip}`
  // (an export is no edit)
  const v = (await call('GET')).body.version
  await sql`UPDATE clips SET status = 'done', output_url = 'x', layers = (layers - 'editedSinceExport') || '{"opened": true}' WHERE id = ${clip}`
  await sql`UPDATE caption_styles SET emphasis = '{"1": true}' WHERE clip_id = ${clip}`
  assert.equal((await call('GET')).body.version, v)
})

test('two phones saving at one moment: one wins, the other is told; the answer lost and sent again: the same answer', db, async () => {
  const a = (await call('GET')).body
  const edits = ['one', 'two', 'three', 'four'].map(t => ({ ...same(a), textOverlays: [{ ...a.textOverlays[0], text: t }] }))
  const all = await Promise.all(edits.map(e => call('POST', e)))
  assert.deepEqual(all.map(r => r.status).sort(), [200, 409, 409, 409], JSON.stringify(all))
  const won = edits[all.findIndex(r => r.status === 200)].textOverlays[0].text
  const b = (await call('GET')).body
  assert.equal(b.textOverlays[0].text, won)
  const e = { ...same(b), textOverlays: [] }
  const first = await call('POST', e, 'save-abcdef-1'), again = await call('POST', e, 'save-abcdef-1')
  assert.deepEqual([first.status, again.status, again.body.version], [200, 200, first.body.version])
})

test('the website and the phone at one moment: both end, neither half of the other', db, async () => {
  const { saveClip } = await import('@/server/services/clips')
  for (let i = 0; i < 8; i++) {
    const e = same((await call('GET')).body), web = { ...structuredClone(e), textOverlays: [{ id: id(), text: `web ${i}`, start_ms: 0, end_ms: 900, x: 0, y: 0, font: 'Inter', size: 9, color: '#fff' }] }
    const phone = { ...structuredClone(e), textOverlays: [{ ...web.textOverlays[0], id: id(), text: `phone ${i}` }] }
    const [, p] = await Promise.all([saveClip(user, clip, web as never), call('POST', phone)])
    assert.ok([200, 409].includes(p.status), JSON.stringify(p))
    const now = (await call('GET')).body.textOverlays.map((t: any) => t.text)
    assert.ok(now.length === 1 && [`web ${i}`, `phone ${i}`].includes(now[0]), JSON.stringify(now))
  }
})

test('changed at the very moment the phone opens it: kept, or the phone’s save is refused', db, async () => {
  const sql = (await import('@/lib/db')).default
  for (let i = 0; i < 40; i++) {
    const trims = [[11000 + i, 11500 + i]], opening = call('GET')
    await new Promise(r => setTimeout(r, i % 8)); await sql`UPDATE clips SET trim_ranges = ${sql.json(trims)} WHERE id = ${clip}`
    await call('POST', same((await opening).body))
    const [now] = await sql`SELECT trim_ranges FROM clips WHERE id = ${clip}`
    assert.deepEqual(now.trim_ranges, trims, `round ${i}`)
  }
})

test('key words picked meanwhile stay; changed on the phone, they are saved', db, async () => {
  const sql = (await import('@/lib/db')).default
  const stored = async () => (await sql`SELECT emphasis FROM caption_styles WHERE clip_id = ${clip}`)[0].emphasis
  await sql`UPDATE caption_styles SET emphasis = '{"1": true}' WHERE clip_id = ${clip}`
  const e = same((await call('GET')).body)
  await sql`UPDATE caption_styles SET emphasis = '{"2": true}' WHERE clip_id = ${clip}`
  assert.equal((await call('POST', e)).status, 200); assert.deepEqual(await stored(), { 2: true })
  const f = same((await call('GET')).body)
  assert.equal((await call('POST', { ...f, captionStyle: { ...f.captionStyle, emphasis: { 3: true } }, keyWords: true })).status, 200)
  assert.deepEqual(await stored(), { 3: true })
})

test('a clip never opened before, opened many times at one moment: one part; no captions yet: it still saves', db, async () => {
  const sql = (await import('@/lib/db')).default
  for (let i = 0; i < 5; i++) {
    const [{ id: fresh }] = await sql<{ id: string }[]>`INSERT INTO clips (video_id, title, start_ms, end_ms, status) VALUES (${video}, 'F', 0, 9000, 'draft') RETURNING id`
    const all = await Promise.all([1, 2, 3, 4].map(() => call('GET', undefined, undefined, fresh)))
    assert.deepEqual(all.map(r => [r.status, r.body.segments?.length]), Array(4).fill([200, 1]))
    assert.equal((await sql`SELECT 1 FROM segments WHERE clip_id = ${fresh}`).length, 1)
    assert.equal(all[0].body.captionStyle, null)
    assert.equal((await call('POST', same(all[0].body), undefined, fresh)).status, 200)
  }
})

test('a brand kit put on and taken off during saves: neither stops the other', db, async () => {
  const sql = (await import('@/lib/db')).default
  const { brandClip } = await import('@/server/services/brandApply')
  const { saveClip } = await import('@/server/services/clips')
  const { createBrandKit } = await import('@/server/services/brandKits')
  const kit = await createBrandKit(user, { name: 'K', data: { handle: 'me', colors: { main: '#112233', accent: '#445566' } } })
  const e = same((await call('GET')).body)
  for (let i = 0; i < 60; i++) await Promise.all([saveClip(user, clip, structuredClone(e) as never), brandClip(user, clip, i % 2 ? null : kit.id)])
  await sql`UPDATE clips SET brand = NULL WHERE id = ${clip}`
})

test('another person’s clip, and shapes that fit nothing', db, async () => {
  const sql = (await import('@/lib/db')).default
  const { issueSession } = await import('./tokens')
  const a = (await call('GET')).body, mine = token
  const [o] = await sql<{ id: string }[]>`INSERT INTO users (email, "emailVerified") VALUES (${`edit-${id()}@x.test`}, now()) RETURNING id`
  token = (await issueSession(o.id)).accessToken
  assert.deepEqual([(await call('GET')).status, (await call('POST', same(a))).status], [404, 404])
  token = mine
  await sql`DELETE FROM users WHERE id = ${o.id}`
  for (const bad of [{}, { ...same(a), base: 'x' }, { ...same(a), segments: [] }, { ...same(a), segments: [{ ...same(a).segments[0], start_ms: null }] }, { ...same(a), overlays: 'x' }]) {
    assert.equal((await call('POST', bad)).status, 400)
  }
  assert.equal((await call('GET')).body.version, a.version)
})

test('longer than its stretch of the video (a part copied under a video on top): opened again with the times it was saved with', db, async () => {
  const e = same((await call('GET')).body), one = (from: number, to: number, o: object = {}) => ({ id: id(), start_ms: from, end_ms: to, layout: 'vertical', sort_order: from, crop_boxes: [{ id: id(), slot_index: 0, source_offset_ms: from, keyframes: [], ...o }] })
  const s = await call('POST', { ...e, layers: null, transitions: [], segments: [one(0, 28000), one(28000, 31000, { source_video_id: broll }), one(31000, 56000)] })
  assert.equal(s.status, 200, JSON.stringify(s.body))
  const r = (await call('GET')).body
  assert.deepEqual([r.segments.map((x: any) => [x.start_ms, x.end_ms]), r.version, r.clip.layers.end], [[[0, 28000], [28000, 31000], [31000, 56000]], s.body.version, 56000])
})

test('files a save may name: their own Pro edit’s always; on the website only what is known to be someone else’s is refused', db, async () => {
  const { onlyTheirFiles } = await import('./edit'), sql = (await import('@/lib/db')).default
  const [o] = await sql<{ id: string }[]>`INSERT INTO users (email, "emailVerified") VALUES (${`edit-${id()}@x.test`}, now()) RETURNING id`
  const [video] = await sql<{ video_id: string }[]>`SELECT video_id FROM clips WHERE id = ${clip}`
  const pro = async (who: string) => (await sql<{ id: string }[]>`INSERT INTO pro_edit_jobs (video_id, user_id, video_ids, status) VALUES (${video.video_id}, ${who}, ${sql.json([video.video_id])}, 'done') RETURNING id`)[0].id
  const own = await pro(user), theirs = await pro(o.id)
  const [v2] = await sql<{ id: string }[]>`INSERT INTO videos (user_id, source_type, storage_path, status, duration_ms, title) VALUES (${o.id}, 'upload', 'raw/a.mp4', 'ready', 60000, 'V') RETURNING id`
  const [c2] = await sql<{ id: string }[]>`INSERT INTO clips (video_id, title, start_ms, end_ms, status) VALUES (${v2.id}, 'C', 0, 4000, 'done') RETURNING id`
  const ok = (path: string, known: boolean) => onlyTheirFiles(user, clip, { overlays: [{ storage_path: path }] }, known).then(() => true, () => false)
  try {
    const [phone, site] = await Promise.all([false, true].map(async known => {
      const out: Record<string, boolean> = {}
      for (const [name, path] of Object.entries({
        mine: `overlays/${user}/a.png`, myPro: `pro_edits/${own}/edit/1_jazz.mp3`, ours: 'templates/icons/instagram-v1.png', oursUp: 'templates/icons/../../raw/x.png',
        other: `overlays/${o.id}/secret.png`, otherCase: `overlays/${o.id.toUpperCase()}/secret.png`, otherPro: `pro_edits/${theirs}/edit/1_jazz.mp3`, otherLogo: `brand/${o.id}/x.png`, otherExport: `clips/${c2.id}/output.mp4`, otherFrames: `device/${v2.id}/thumbs/1.jpg`, logoUp: `brand/${o.id}/../../raw/${o.id}/x.mp4`, up: `overlays/${user}/../${o.id}/secret.png`, dot: `overlays/./${o.id}/secret.png`, slash: `/overlays/${o.id}/secret.png`, twice: `overlays//${o.id}/secret.png`,
        mySong: `pro_edit_songs/${user}/a.mp3`, myClean: `clips/${clip}/clean/a.m4a`,
      })) out[name] = await ok(path, known)
      return out
    }))
    const no = { other: false, otherCase: false, otherPro: false, otherLogo: false, otherExport: false, otherFrames: false, logoUp: false, up: false, dot: false, slash: false, twice: false, mySong: true, myClean: true }
    assert.deepEqual(phone, { mine: true, myPro: true, ours: true, oursUp: false, ...no })
    assert.deepEqual(site, { mine: true, myPro: true, ours: true, oursUp: false, ...no, otherLogo: true })
  } finally { await sql`DELETE FROM users WHERE id = ${o.id}`; await sql`DELETE FROM pro_edit_jobs WHERE id = ANY(${[own, theirs]})` }
})
