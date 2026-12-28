// Direct small uploads (spec 015 T073). Run: npx tsx --test src/server/services/directUploads.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { planDirectUpload, finishDirectUpload, makeDirectUploadHandlers, DIRECT_LIMITS, type UploadStore } from './directUploads'

const U = 'aaaaaaaa-2222-4333-8444-555555555555'
const OTHER = 'bbbbbbbb-2222-4333-8444-555555555555'
const MB = 1024 * 1024

function fakeStore(objects: Record<string, { size: number; type: string; body?: Buffer }> = {}) {
  const calls: string[] = []
  const store: UploadStore = {
    signPut: async (key, type, size, expiresIn) => { calls.push(`sign ${key} ${type} ${size} ${expiresIn}`); return `https://r2.example/${key}?sig` },
    signGet: async (key, expiresIn) => { calls.push(`get-url ${key} ${expiresIn}`); return `https://r2.example/${key}?read` },
    head: async key => { calls.push(`head ${key}`); const o = objects[key]; return o ? { size: o.size, type: o.type } : null },
    read: async (key, maxBytes) => { calls.push(`read ${key} ${maxBytes}`); return objects[key]?.body ?? Buffer.alloc(0) },
    remove: async key => { calls.push(`remove ${key}`); delete objects[key] },
  }
  return { store, calls, objects }
}
const colours = async () => ({ main: '#ff0000', accent: null, palette: ['#ff0000'] })

async function rejects(p: Promise<unknown>, status: number, msg?: RegExp) {
  await assert.rejects(p, (e: { status?: number; message?: string }) => {
    assert.equal(e.status, status, e.message)
    if (msg) assert.match(e.message ?? '', msg)
    return true
  })
}

// ── before signing: size and type ─────────────────────────────────────────────

test('a 100 MB photo is refused at once: nothing signed, nothing stored', async () => {
  const { store, calls } = fakeStore()
  await rejects(planDirectUpload(store, U, { kind: 'overlay', name: 'big.jpg', type: 'image/jpeg', size: 100 * MB }), 413)
  assert.deepEqual(calls, [])
})

test('wrong types, empty files and unknown kinds are refused before signing', async () => {
  const { store, calls } = fakeStore()
  await rejects(planDirectUpload(store, U, { kind: 'overlay', name: 'x.exe', type: 'application/x-msdownload', size: 10 }), 415)
  await rejects(planDirectUpload(store, U, { kind: 'overlay', name: 'x.svg', type: 'image/svg+xml', size: 10 }), 415)
  await rejects(planDirectUpload(store, U, { kind: 'overlay', name: 'x.png', type: 'image/png', size: 0 }), 400)
  await rejects(planDirectUpload(store, U, { kind: 'music', name: 'x.txt', type: 'text/plain', size: 10 }), 415)
  await rejects(planDirectUpload(store, U, { kind: 'music', name: 'x.mp3', type: 'audio/mpeg', size: 21 * MB }), 413)
  await rejects(planDirectUpload(store, U, { kind: 'logo', name: 'x.gif', type: 'image/gif', size: 10 }), 415)
  await rejects(planDirectUpload(store, U, { kind: 'logo', name: 'x.png', type: 'image/png', size: 6 * MB }), 413)
  await rejects(planDirectUpload(store, U, { kind: 'font', name: 'x.woff2', type: 'font/woff2', size: 10 }), 415)
  await rejects(planDirectUpload(store, U, { kind: 'font', name: 'x.ttf', type: 'font/ttf', size: 11 * MB }), 413)
  await rejects(planDirectUpload(store, U, { kind: 'video' as never, name: 'x.mp4', type: 'video/mp4', size: 10 }), 400)
  await rejects(planDirectUpload(store, U, { kind: 'overlay', name: 'x.png', type: 'image/png', size: Number.NaN }), 400)
  assert.deepEqual(calls, [])
})

test('a photo: any picture type the old route took (HEIC, no type but a picture name), never SVG', async () => {
  const { store } = fakeStore()
  const h = await planDirectUpload(store, U, { kind: 'overlay', name: 'IMG_1.HEIC', type: 'image/heic', size: 10 })
  assert.match(h.key, /\.heic$/)
  assert.deepEqual(h.headers, { 'Content-Type': 'image/heic' })
  const j = await planDirectUpload(store, U, { kind: 'overlay', name: 'x.jpeg', type: '', size: 10 })
  assert.deepEqual(j.headers, { 'Content-Type': 'image/jpeg' })
  await rejects(planDirectUpload(store, U, { kind: 'overlay', name: 'x.svg', type: '', size: 10 }), 415)
  await rejects(planDirectUpload(store, U, { kind: 'overlay', name: 'x', type: '', size: 10 }), 415)
})

test('the limits are the old routes\' limits (music 20 MB, logo 5 MB, font 10 MB) and 25 MB for a photo', () => {
  assert.equal(DIRECT_LIMITS.music, 20 * MB)
  assert.equal(DIRECT_LIMITS.logo, 5 * MB)
  assert.equal(DIRECT_LIMITS.font, 10 * MB)
  assert.equal(DIRECT_LIMITS.overlay, 25 * MB)
})

test('signed: a key in the person\'s own folder, the type and exact size bound into the link, 10 minutes', async () => {
  const { store, calls } = fakeStore()
  const p = await planDirectUpload(store, U, { kind: 'overlay', name: 'My Photo!.PNG', type: 'image/png', size: 1234 })
  assert.match(p.key, new RegExp(`^overlays/${U}/[0-9a-f-]{36}--My-Photo\\.png$`))
  assert.equal(p.url, `https://r2.example/${p.key}?sig`)
  assert.deepEqual(p.headers, { 'Content-Type': 'image/png' })
  assert.deepEqual(calls, [`sign ${p.key} image/png 1234 600`])
  const m = await planDirectUpload(store, U, { kind: 'music', name: 'song.mp3', type: 'audio/mpeg', size: 5 * MB })
  assert.match(m.key, new RegExp(`^audio/${U}/[0-9a-f-]{36}--song\\.mp3$`))
  const l = await planDirectUpload(store, U, { kind: 'logo', name: 'logo.webp', type: 'image/webp', size: 99 })
  assert.match(l.key, new RegExp(`^brand/${U}/[0-9a-f-]{36}\\.webp$`))
  const f = await planDirectUpload(store, U, { kind: 'font', name: 'Brand Bold.otf', type: '', size: 99 })
  assert.match(f.key, new RegExp(`^brand/${U}/fonts/[0-9a-f-]{36}$`))
  assert.deepEqual(f.headers, { 'Content-Type': 'font/otf' })
})

// ── after the upload: checked again, then answered like the old route ─────────

test('finishing someone else\'s file, another kind\'s file, or a path trick: 404, nothing read', async () => {
  const { store, calls } = fakeStore()
  await rejects(finishDirectUpload(store, U, { kind: 'overlay', key: `overlays/${OTHER}/x.png` }, { colours }), 404)
  await rejects(finishDirectUpload(store, U, { kind: 'overlay', key: `audio/${U}/x.mp3` }, { colours }), 404)
  await rejects(finishDirectUpload(store, U, { kind: 'overlay', key: `overlays/${U}/../${OTHER}/x.png` }, { colours }), 404)
  await rejects(finishDirectUpload(store, U, { kind: 'logo', key: `brand/${U}/fonts/x` }, { colours }), 404)
  await rejects(finishDirectUpload(store, U, { kind: 'font', key: `brand/${U}/x.png` }, { colours }), 404)
  assert.deepEqual(calls, [])
})

test('not uploaded (yet): 404', async () => {
  const { store } = fakeStore()
  await rejects(finishDirectUpload(store, U, { kind: 'overlay', key: `overlays/${U}/11111111-2222-4333-8444-555555555555.png` }, { colours }), 404)
})

test('bigger than allowed after all (a lying browser): removed, 413', async () => {
  const key = `overlays/${U}/11111111-2222-4333-8444-555555555555.png`
  const { store, calls, objects } = fakeStore({ [key]: { size: 30 * MB, type: 'image/png' } })
  await rejects(finishDirectUpload(store, U, { kind: 'overlay', key }, { colours }), 413)
  assert.ok(calls.includes(`remove ${key}`))
  assert.equal(objects[key], undefined)
})

test('a photo: { storage_path, preview_url } as /api/overlays/upload answers', async () => {
  const key = `overlays/${U}/11111111-2222-4333-8444-555555555555--a.png`
  const { store } = fakeStore({ [key]: { size: 100, type: 'image/png' } })
  assert.deepEqual(await finishDirectUpload(store, U, { kind: 'overlay', key }, { colours }), { storage_path: key, preview_url: `https://r2.example/${key}?read` })
})

test('a song: { storage_path, url } as /api/audio/upload answers', async () => {
  const key = `audio/${U}/11111111-2222-4333-8444-555555555555--s.mp3`
  const { store } = fakeStore({ [key]: { size: 100, type: 'audio/mpeg' } })
  assert.deepEqual(await finishDirectUpload(store, U, { kind: 'music', key }, { colours }), { storage_path: key, url: `https://r2.example/${key}?read` })
})

test('a logo: its colours read from the stored picture (at most 5 MB read); { path, url, colors }', async () => {
  const key = `brand/${U}/11111111-2222-4333-8444-555555555555.png`
  const { store, calls } = fakeStore({ [key]: { size: 100, type: 'image/png', body: Buffer.from('png') } })
  const out = await finishDirectUpload(store, U, { kind: 'logo', key }, { colours })
  assert.deepEqual(out, { path: key, url: `https://r2.example/${key}?read`, colors: { main: '#ff0000', accent: null, palette: ['#ff0000'] } })
  assert.ok(calls.includes(`read ${key} ${5 * MB}`))
  assert.ok(calls.includes(`get-url ${key} ${7 * 24 * 60 * 60}`), 'a 7-day link, like the old route')
})

test('a font: must start like a TTF / OTF, else removed; { family, name } as /api/brand-kits/font answers', async () => {
  const id = '11111111-2222-4333-8444-555555555555'
  const key = `brand/${U}/fonts/${id}`
  const good = fakeStore({ [key]: { size: 100, type: 'font/ttf', body: Buffer.from([0, 1, 0, 0, 9, 9]) } })
  assert.deepEqual(await finishDirectUpload(good.store, U, { kind: 'font', key, name: 'my_brand-Bold.ttf' }, { colours }), { family: `BrandFont-${id}`, name: 'my brand Bold' })
  const bad = fakeStore({ [key]: { size: 100, type: 'font/ttf', body: Buffer.from('<html>') } })
  await rejects(finishDirectUpload(bad.store, U, { kind: 'font', key, name: 'x.ttf' }, { colours }), 400, /TTF or OTF/)
  assert.ok(bad.calls.includes(`remove ${key}`))
})

// ── the switch ────────────────────────────────────────────────────────────────

test('DIRECT_UPLOADS unset: both routes answer 404 and touch nothing (the browser uses the old routes)', async () => {
  const { store, calls } = fakeStore()
  let asked = 0
  const h = makeDirectUploadHandlers({ enabled: () => false, userId: async () => { asked++; return U }, store: () => store, colours })
  const body = JSON.stringify({ kind: 'overlay', name: 'a.png', type: 'image/png', size: 10 })
  assert.equal((await h.sign(new Request('http://x', { method: 'POST', body }))).status, 404)
  assert.equal((await h.done(new Request('http://x', { method: 'POST', body }))).status, 404)
  assert.equal(asked, 0)
  assert.deepEqual(calls, [])
})

test('switch on: signed-out 401; a bad body 400; a refused file answers its status and message', async () => {
  const { store } = fakeStore()
  const off = makeDirectUploadHandlers({ enabled: () => true, userId: async () => null, store: () => store, colours })
  assert.equal((await off.sign(new Request('http://x', { method: 'POST', body: '{}' }))).status, 401)
  const h = makeDirectUploadHandlers({ enabled: () => true, userId: async () => U, store: () => store, colours })
  assert.equal((await h.sign(new Request('http://x', { method: 'POST', body: 'nope' }))).status, 400)
  const big = await h.sign(new Request('http://x', { method: 'POST', body: JSON.stringify({ kind: 'overlay', name: 'a.png', type: 'image/png', size: 100 * MB }) }))
  assert.equal(big.status, 413)
  assert.match((await big.json()).error, /25 MB/)
  const ok = await h.sign(new Request('http://x', { method: 'POST', body: JSON.stringify({ kind: 'overlay', name: 'a.png', type: 'image/png', size: 10 }) }))
  assert.equal(ok.status, 200)
  const p = await ok.json()
  assert.ok(p.key && p.url && p.headers)
})
