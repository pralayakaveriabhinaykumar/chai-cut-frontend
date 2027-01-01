import { test, after, before, mock } from 'node:test'
import assert from 'node:assert/strict'
import { NextRequest } from 'next/server'

// Devices, photo, the brand on a clip and Ask AI, as the phone calls them. Needs a LOCAL Postgres (DATABASE_URL … AUTH_SECRET)
const LOCAL = /@(127\.0\.0\.1|localhost)[:/]/.test(process.env.DATABASE_URL ?? '') && !!process.env.AUTH_SECRET
const db = { skip: LOCAL ? false : 'needs a local database' }

const params = <T>(p: T) => ({ params: Promise.resolve(p) })
const req = (method: string, token: string, body?: unknown, key?: string) => new NextRequest('http://localhost/api/app/v1/x', {
  method, headers: { authorization: `Bearer ${token}`, ...(key ? { 'idempotency-key': key } : {}) },
  ...(body === undefined ? {} : { body: body instanceof FormData ? body : JSON.stringify(body) }),
})
const read = async (res: Response) => ({ status: res.status, body: await res.json() })
const ids: string[] = []
let me = '', other = '', token = '', video = '', clip = '', kit = '', theirs = ''

before(async () => {
  if (!LOCAL) return
  Object.assign(process.env, { CREDITS_MODE: 'on', GEMINI_API_KEY: 'test', AI_CLIPS_STRONG_MODEL: 'off' })
  delete process.env.GOOGLE_CLOUD_PROJECT
  const sql = (await import('@/lib/db')).default
  const { issueSession } = await import('./tokens')
  const { grant, ensureCreditsSchema } = await import('@/server/services/credits')
  const { createBrandKit } = await import('@/server/services/brandKits')
  await ensureCreditsSchema()
  for (const tag of ['me', 'other']) {
    const [u] = await sql`INSERT INTO users (email, "emailVerified") VALUES (${`app-account-${tag}-${Date.now()}@example.com`}, now()) RETURNING id`
    ids.push(u.id as string)
    await sql`INSERT INTO admin_plan_grants (user_id, plan, granted_by, reason) VALUES (${u.id}, 'creator', 'app-account-test', 'test')`
  }
  ;[me, other] = ids
  await grant(me, { kind: 'plan', amount: 500, expiresAt: null, sourceRef: `app-account-test:${me}` })
  token = (await issueSession(me)).accessToken
  ;[{ id: video }] = await sql`INSERT INTO videos (user_id, source_type, title, status, duration_ms) VALUES (${me}, 'upload', 'Talk', 'ready', 120000) RETURNING id`
  ;[{ id: clip }] = await sql`INSERT INTO clips (video_id, start_ms, end_ms, title) VALUES (${video}, 0, 20000, 'One') RETURNING id`
  const [t] = await sql`INSERT INTO transcripts ${sql({ video_id: video, whole_video: true } as never)} RETURNING id`
  // (40 sentences of 5 words, 3 s each)
  await sql`INSERT INTO transcript_words ${sql(Array.from({ length: 200 }, (_, i) => ({ transcript_id: t.id as string, word: i % 5 === 4 ? 'end.' : `word${i}`, start_ms: i * 600, end_ms: i * 600 + 500 })) as never)}`
  kit = (await createBrandKit(me, { name: 'Mine' })).id
  theirs = (await createBrandKit(other, { name: 'Theirs' })).id
})
after(async () => {
  if (!LOCAL) return
  const sql = (await import('@/lib/db')).default
  for (const id of ids) await sql`DELETE FROM users WHERE id = ${id}`
  await sql.end({ timeout: 2 })
})

test('a browser is named as people say it', async () => {
  const { deviceName } = await import('./account')
  assert.equal(deviceName('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36'), 'Chrome on Windows')
  assert.equal(deviceName('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/130.0 Safari/537.36 Edg/130.0'), 'Edge on Windows')
  assert.equal(deviceName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605 Version/18.0 Safari/604'), 'Safari on iPhone')
  assert.equal(deviceName('Khushi’s iPhone'), 'Khushi’s iPhone')
  assert.equal(deviceName(null), 'A device')
  assert.deepEqual(['ShortcutApp/1.2.0 ios Khushi’s iPhone', 'ShortcutApp/1.0 android', 'ShortcutApp/? ios', 'ShortcutApp/1.2.0'].map(deviceName), ['Khushi’s iPhone', 'Android phone', 'iPhone', 'A phone'])
})

test('devices: this phone first; signing out the others leaves it, and nobody else’s, signed in', db, async () => {
  const sql = (await import('@/lib/db')).default
  const { issueSession } = await import('./tokens')
  const { registerToken } = await import('./push')
  const { verifyAccess } = await import('./tokens')
  const { GET, DELETE } = await import('@/app/api/app/v1/me/devices/route')
  const second = (await issueSession(me)).accessToken
  const stranger = (await issueSession(other)).accessToken
  await registerToken(me, (await verifyAccess(second)).sid, 'ExponentPushToken[second-phone]', 'ios')
  const list = await read(await GET(req('GET', token)))
  assert.deepEqual([list.status, list.body.devices.length, list.body.devices[0].current, list.body.devices[1].current], [200, 2, true, false])
  assert.equal((await DELETE(req('DELETE', token))).status, 200)
  assert.equal((await DELETE(req('DELETE', token))).status, 200)
  assert.equal((await read(await GET(req('GET', token)))).body.devices.length, 1)
  assert.equal((await read(await GET(req('GET', second)))).body.code, 'signed_out')
  assert.equal((await GET(req('GET', stranger))).status, 200)
  assert.equal((await sql`SELECT 1 FROM push_tokens WHERE user_id = ${me}`).length, 0)
})

test('photo: put up, shown as a link of its own, taken off; what isn’t a picture is refused', db, async () => {
  const { r2 } = await import('@/lib/r2')
  const sent = mock.method(r2, 'send', async () => ({}))
  try {
    const { GET, POST, DELETE } = await import('@/app/api/app/v1/me/photo/route')
    const form = (bytes: number[]) => { const f = new FormData(); f.set('file', new File([new Uint8Array(bytes)], 'me.jpg')); return f }
    assert.equal((await read(await GET(req('GET', token)))).body.url, null)
    assert.equal((await POST(req('POST', token, form([1, 2, 3, 4])))).status, 400)
    // (a huge one is let go of as it arrives, not read whole; its length isn't always told)
    let read0 = 0
    const huge = new ReadableStream({ pull(c) { read0++; if (read0 > 300) c.close(); else c.enqueue(new Uint8Array(1024 * 1024)) } })
    const big = await POST(new NextRequest('http://localhost/x', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'multipart/form-data; boundary=x' }, body: huge, duplex: 'half' } as never))
    assert.deepEqual([big.status, (await big.json()).code, read0 < 10], [400, 'too_large', true], `${read0} MB read`)
    assert.equal(sent.mock.callCount(), 0)
    const put = await read(await POST(req('POST', token, form([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]))))
    assert.equal(put.status, 200, JSON.stringify(put.body))
    assert.match(put.body.url, new RegExp(`avatars/${me}/`))
    assert.equal((await DELETE(req('DELETE', token))).status, 200)
    assert.equal((await read(await GET(req('GET', token)))).body.url, null)
  } finally { sent.mock.restore() }
})

test('brand: mine goes on and comes off; another person’s kit is refused; not while the clip exports', db, async () => {
  const sql = (await import('@/lib/db')).default
  const { GET, POST } = await import('@/app/api/app/v1/clips/[clipId]/brand/route')
  const p = params({ clipId: clip })
  const on = await read(await POST(req('POST', token, { kit }), p))
  assert.deepEqual([on.status, on.body.kit], [200, kit], JSON.stringify(on.body))
  const now = await read(await GET(req('GET', token), p))
  assert.deepEqual([now.body.kit, now.body.kits.map((k: { id: string }) => k.id)], [kit, [kit]])
  assert.equal((await POST(req('POST', token, { kit: theirs }), p)).status, 403)
  // (shared with me, its owner's team plan given by us: what is listed can be put on)
  const plan = async (to: string) => { await sql`UPDATE admin_plan_grants SET plan = ${to} WHERE user_id = ${other}` }
  await sql`INSERT INTO brand_kit_shares (kit_id, user_id) VALUES (${theirs}, ${me})`
  await plan('creator')
  assert.ok((await read(await GET(req('GET', token), p))).body.kits.some((k: { id: string }) => k.id === theirs))
  assert.equal((await POST(req('POST', token, { kit: theirs }), p)).status, 200)
  await plan('starter')
  assert.equal((await POST(req('POST', token, { kit: theirs }), p)).status, 403)
  await sql`UPDATE clips SET status = 'rendering' WHERE id = ${clip}`
  assert.equal((await read(await POST(req('POST', token, { kit: null }), p))).body.code, 'busy')
  await sql`UPDATE clips SET status = 'draft' WHERE id = ${clip}`
  assert.equal((await read(await POST(req('POST', token, { kit: null }), p))).body.kit, null)
})

test('Ask AI: the price is asked first; a repeat of one tap pays once; a failed search costs nothing; a result becomes an Ask AI clip', db, async () => {
  const sql = (await import('@/lib/db')).default
  const { balance } = await import('@/server/services/credits')
  const { GET, POST } = await import('@/app/api/app/v1/videos/[videoId]/ask/route')
  const p = params({ videoId: video })
  const have = async () => (await balance(me)).balance
  const was = await have()
  const real = globalThis.fetch
  let asked = 0, up = true
  globalThis.fetch = (async () => {
    asked++
    if (!up) return new Response('no', { status: 400 })
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify([{ start_line: 1, end_line: 8, title: 'A funny bit', summary: 's', reason: 'It is funny', hook: 9, emotion: 9, story: 9, value: 9, clarity: 9 }]) }] } }] })
  }) as typeof fetch
  try {
    const price = await read(await GET(req('GET', token), p))
    assert.ok(price.body.credits > 0 && price.body.balance === was, JSON.stringify(price.body))
    const first = await read(await POST(req('POST', token, { query: 'funny' }), p))
    assert.deepEqual([first.status, first.body.code, first.body.credits, asked, await have()], [402, 'ask_costs', price.body.credits, 0, was])

    up = false
    const failed = await read(await POST(req('POST', token, { query: 'funny', pay: true }, 'tap-fails-1'), p))
    assert.deepEqual([failed.status, failed.body.code], [503, 'ai_failed'])
    assert.equal(await have(), was)

    up = true
    const found = await read(await POST(req('POST', token, { query: 'funny', pay: true }, 'tap-works-1'), p))
    assert.equal(found.status, 200, JSON.stringify(found.body))
    assert.equal(found.body.moments[0].title, 'A funny bit')
    const calls = asked
    const again = await read(await POST(req('POST', token, { query: 'funny', pay: true }, 'tap-works-1'), p))
    assert.deepEqual([again.body, asked, await have()], [found.body, calls, was - price.body.credits])

    const m = found.body.moments[0]
    const { POST: add } = await import('@/app/api/app/v1/videos/[videoId]/clips/route')
    const made = await read(await add(req('POST', token, { startMs: m.startMs, endMs: m.endMs, title: m.title, ask: { query: 'funny', reason: `\0${'a'.repeat(299)}😀`, score: m.score } }), p))
    assert.equal(made.status, 200, JSON.stringify(made.body))
    const [e] = await sql`SELECT source, suggestion FROM ai_suggestion_events WHERE clip_id = ${made.body.clip.id} AND event = 'used'`
    assert.deepEqual([e?.source, e?.suggestion?.query, e?.suggestion?.score], ['clip_search', 'funny', m.score])
    const { GET: board } = await import('@/app/api/app/v1/clips/route')
    await sql`UPDATE clips SET layers = ${sql.json({ opened: true })} WHERE id = ${clip}`
    const all = (await read(await board(req('GET', token)))).body.clips as { id: string; origin: string; edited: boolean }[]
    assert.deepEqual([clip, made.body.clip.id].map(id => { const c = all.find(x => x.id === id)!; return [c.origin, c.edited] }), [['yours', true], ['ask', false]])

    const { forgetSwitches } = await import('@/server/switches')
    await sql`INSERT INTO switches (name, off) VALUES ('ask_ai', true) ON CONFLICT (name) DO UPDATE SET off = true`
    forgetSwitches()
    const offNow = await read(await POST(req('POST', token, { query: 'sad', pay: true }, 'tap-off-1'), p))
    await sql`DELETE FROM switches WHERE name = 'ask_ai'`
    forgetSwitches()
    assert.deepEqual([offNow.status, offNow.body.code], [503, 'off'])
  } finally { globalThis.fetch = real }
})

test('brand kits: a change keeps what the app does not show; a shared kit is changed only by who may; the plan’s number holds', db, async () => {
  const sql = (await import('@/lib/db')).default
  const { GET, POST } = await import('@/app/api/app/v1/brand-kits/route')
  const { PATCH, DELETE } = await import('@/app/api/app/v1/brand-kits/[kitId]/route')
  const at = (id: string) => params({ kitId: id })
  const all = async () => (await read(await GET(req('GET', token)))).body as { kits: { id: string; name: string; canEdit: boolean; sharedBy: string | null; isDefault: boolean }[]; limit: number; looks: { id: string }[] }
  const first = await all()
  assert.deepEqual(first.kits.map(k => [k.name, k.canEdit, k.sharedBy]), [['Mine', true, null]])

  // (what only the website's page has: the Branded card's title, a gradient, more caption looks)
  await sql`UPDATE brand_kits SET data = jsonb_set(data, '{card_title}', '"My show"') WHERE id = ${kit}`
  const made = await read(await PATCH(req('PATCH', token, { handle: '@ana', colors: { accent: '#FF0000' }, captions: { on: true, look: first.looks[1].id }, logo: { corner: 'bl', size: 0.3 } }), at(kit)))
  assert.deepEqual([made.status, made.body.kit.handle, made.body.kit.colors.accent, made.body.kit.captions.look, made.body.kit.logo.corner], [200, 'ana', '#ff0000', first.looks[1].id, 'bl'])
  await PATCH(req('PATCH', token, { title: { color: '#00ff00' } }), at(kit))
  const [{ data }] = await sql`SELECT data FROM brand_kits WHERE id = ${kit}`
  assert.deepEqual([data.card_title, data.handle, data.captions.on, data.title.color, data.colors.auto ?? false], ['My show', 'ana', true, '#00ff00', false])

  assert.equal((await read(await PATCH(req('PATCH', token, { captions: { look: 'no-such-look' } }), at(kit)))).status, 400)
  for (const id of [theirs, 'not-an-id']) assert.equal((await read(await PATCH(req('PATCH', token, { handle: 'x' }), at(id)))).status, 404)
  // (shared: "can use" may not change it, "can edit" may, neither may delete it)
  await sql`DELETE FROM brand_kit_shares WHERE kit_id = ${theirs}`
  await sql`UPDATE admin_plan_grants SET ended_at = NULL, ends_at = NULL, plan = 'creator' WHERE user_id = ${other}`
  await sql`INSERT INTO brand_kit_shares (kit_id, user_id, role) VALUES (${theirs}, ${me}, 'use')`
  assert.equal((await read(await PATCH(req('PATCH', token, { handle: 'x' }), at(theirs)))).status, 403)
  await sql`UPDATE brand_kit_shares SET role = 'edit' WHERE kit_id = ${theirs}`
  assert.deepEqual([(await read(await PATCH(req('PATCH', token, { handle: 'x' }), at(theirs)))).status, (await read(await DELETE(req('DELETE', token), at(theirs)))).status], [200, 404])
  await sql`DELETE FROM brand_kit_shares WHERE kit_id = ${theirs}`

  // (Pro: four; one tap sent twice makes one)
  const one = await read(await POST(req('POST', token, {}, 'kit-tap-1')))
  assert.equal((await read(await POST(req('POST', token, {}, 'kit-tap-1')))).body.kit.id, one.body.kit.id)
  await POST(req('POST', token, {})); await POST(req('POST', token, {}))
  const over = await read(await POST(req('POST', token, {})))
  assert.deepEqual([over.status, /upgrade/i.test(over.body.error), (await all()).kits.length], [403, false, 4])
  // (one default; deleting)
  await PATCH(req('PATCH', token, { isDefault: true }), at(kit)); await PATCH(req('PATCH', token, { isDefault: true }), at(one.body.kit.id))
  assert.deepEqual((await all()).kits.filter(k => k.isDefault).map(k => k.id), [one.body.kit.id])
  assert.equal((await read(await DELETE(req('DELETE', token), at(one.body.kit.id)))).status, 200)
  assert.equal((await all()).kits.length, 3)
})

test('two kits made the default at one moment: exactly one is', db, async () => {
  const sql = (await import('@/lib/db')).default
  const { updateBrandKit } = await import('@/server/services/brandKits')
  const [{ id }] = await sql`INSERT INTO users (email, plan, "emailVerified") VALUES (${`two-${Date.now()}@x.test`}, 'creator', now()) RETURNING id`
  const [a, b] = await sql`INSERT INTO brand_kits (user_id, name, data) VALUES (${id}, 'A', '{}'), (${id}, 'B', '{}') RETURNING id`
  for (let i = 0; i < 12; i++) {
    await Promise.all([a, b].map(k => updateBrandKit(id, k.id, { data: (now: object) => ({ ...now, is_default: true }) as never })))
    const [{ n }] = await sql`SELECT count(*)::int AS n FROM brand_kits WHERE user_id = ${id} AND (data->>'is_default')::boolean`
    assert.equal(n, 1)
  }
})

test('a kit’s logo and font: put up, on the kit, with the logo’s shape and colours; colours chosen by hand stay', db, async () => {
  const sql = (await import('@/lib/db')).default
  const { r2 } = await import('@/lib/r2')
  const sent = mock.method(r2, 'send', async () => ({}))
  try {
    const { POST: logo } = await import('@/app/api/app/v1/brand-kits/[kitId]/logo/route')
    const { POST: font } = await import('@/app/api/app/v1/brand-kits/[kitId]/font/route')
    const { createBrandKit } = await import('@/server/services/brandKits')
    const sharp = (await import('sharp')).default
    const png = await sharp({ create: { width: 200, height: 100, channels: 3, background: '#c01020' } }).png().toBuffer()
    const form = (bytes: Uint8Array, name: string, type: string) => { const f = new FormData(); f.append('file', new File([new Uint8Array(bytes)], name, { type })); return f }
    const mine = await createBrandKit(me, { name: 'Logo kit' }), at = params({ kitId: mine.id })
    const r = await read(await logo(req('POST', token, form(png, 'l.png', 'image/png')), at))
    assert.deepEqual([r.status, r.body.kit.logo.on, r.body.kit.colors.main === '#1c1c22'], [200, true, false])
    const [{ data }] = await sql`SELECT data FROM brand_kits WHERE id = ${mine.id}`
    assert.equal(data.logo.ratio, 0.5)
    await sql`UPDATE brand_kits SET data = jsonb_set(data, '{colors}', '{"main":"#123456","accent":"#654321","extra":[]}') WHERE id = ${mine.id}`
    assert.equal((await read(await logo(req('POST', token, form(png, 'l.png', 'image/png')), at))).body.kit.colors.main, '#123456')
    assert.equal((await read(await logo(req('POST', token, form(png, 'l.gif', 'image/gif')), at))).status, 400)
    // (what it is, not what it is called; an empty one is refused, not "Something went wrong")
    for (const fake of [Buffer.alloc(0), Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>')]) {
      assert.equal((await read(await logo(req('POST', token, form(fake, 'l.png', 'image/png')), at))).status, 400)
    }
    assert.equal((await read(await font(req('POST', token, form(png, 'f.ttf', 'font/ttf')), at))).status, 400)
    const ttf = new Uint8Array([0, 1, 0, 0, 9, 9])
    const withFont = await read(await font(req('POST', token, form(ttf, 'My-Font.ttf', 'font/ttf')), at))
    assert.deepEqual(withFont.body.kit.fonts.map((f: { name: string }) => f.name), ['My Font'])
    const uploads = sent.mock.callCount()
    const no = params({ kitId: theirs })
    assert.equal((await read(await logo(req('POST', token, form(png, 'l.png', 'image/png')), no))).status, 404)
    assert.equal(sent.mock.callCount(), uploads)
  } finally { sent.mock.restore() }
})

test('brand kits: two changes at once both stay; an editor keeps the owner’s intro; a page is not a logo; no more kits than the plan', db, async () => {
  const sql = (await import('@/lib/db')).default
  const { r2 } = await import('@/lib/r2')
  const { PATCH } = await import('@/app/api/app/v1/brand-kits/[kitId]/route')
  const { POST: logo } = await import('@/app/api/app/v1/brand-kits/[kitId]/logo/route')
  const { createBrandKit, listBrandKits, updateBrandKit } = await import('@/server/services/brandKits')
  const [{ id: mine }] = (await listBrandKits(me)).kits
  const at = (id: string) => params({ kitId: id }), dataOf = async (id: string) => (await sql`SELECT data FROM brand_kits WHERE id = ${id}`)[0].data
  for (let i = 0; i < 8; i++) {
    await Promise.all([PATCH(req('PATCH', token, { handle: `h${i}` }), at(mine)), PATCH(req('PATCH', token, { title: { color: `#00000${i}` } }), at(mine)), PATCH(req('PATCH', token, { logo: { size: 0.1 + i / 100 } }), at(mine))])
    const d = await dataOf(mine)
    assert.deepEqual([d.handle, d.title.color, d.logo.size], [`h${i}`, `#00000${i}`, 0.1 + i / 100])
  }
  // (half an emoji at the end, and a null character)
  assert.equal((await read(await PATCH(req('PATCH', token, { name: `${'x'.repeat(39)}😀` }), at(mine)))).body.kit.name, 'x'.repeat(39))

  await sql`INSERT INTO brand_kit_shares (kit_id, user_id, role) VALUES (${theirs}, ${me}, 'edit') ON CONFLICT DO NOTHING`
  const intro = { id: crypto.randomUUID(), ms: 3000, title: 'Hello' }
  await sql`UPDATE brand_kits SET data = jsonb_set(data, '{ends}', COALESCE(data->'ends', '{}') || ${sql.json({ intro })}) WHERE id = ${theirs}`
  assert.equal((await read(await PATCH(req('PATCH', token, { handle: 'team' }), at(theirs)))).status, 200)
  // (and as the website sends it: the whole kit as the editor was shown it, without the intro)
  const shown = (await listBrandKits(me)).kits.find(k => k.id === theirs)!
  assert.equal(shown.data.ends.intro, null)
  await updateBrandKit(me, theirs, { data: shown.data })
  assert.equal((await dataOf(theirs)).ends.intro.id, intro.id)
  await sql`DELETE FROM brand_kit_shares WHERE kit_id = ${theirs}`

  const sent = mock.method(r2, 'send', async () => ({}))
  try {
    const fake = new FormData(); fake.append('file', new File(['<html>hello</html>'], 'a.png', { type: 'image/png' }))
    assert.deepEqual([(await read(await logo(req('POST', token, fake), at(mine)))).status, sent.mock.callCount()], [400, 0])
  } finally { sent.mock.restore() }
  await sql`UPDATE brand_kits SET data = jsonb_set(data, '{logo,path}', ${sql.json(`brand/${me}/l.png`)}) WHERE id = ${mine}`
  const off = (await read(await PATCH(req('PATCH', token, { logo: { remove: true } }), at(mine)))).body.kit.logo
  assert.deepEqual([off.on, off.size], [false, 0.17])

  await sql`DELETE FROM brand_kits WHERE user_id = ${me}`
  const many = await Promise.allSettled(Array.from({ length: 8 }, () => createBrandKit(me, {})))
  assert.equal(many.filter(r => r.status === 'fulfilled').length, 4)
})
