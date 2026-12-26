// The browser side of direct small uploads (spec 015 T073). Run: npx tsx --test src/lib/directUpload.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { uploadFetch } from './directUpload'

type Call = { url: string; method: string; body: unknown; headers?: Record<string, string> }
function fakeFetch(answers: Record<string, (c: Call) => Response | Promise<Response>>) {
  const calls: Call[] = []
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const c: Call = { url, method: init?.method ?? 'GET', body: init?.body, headers: init?.headers as Record<string, string> | undefined }
    calls.push(c)
    const key = Object.keys(answers).find(k => url.startsWith(k))
    if (!key) throw new TypeError('network')
    return answers[key](c)
  }) as typeof fetch
  return { f, calls }
}
const form = (file: File) => { const fd = new FormData(); fd.append('file', file); return fd }
const photo = new File([new Uint8Array(1234)], 'a.png', { type: 'image/png' })
const ok = (body: unknown) => Response.json(body)

test('switch unset: the old route, called exactly as before', async () => {
  const { f, calls } = fakeFetch({ '/api/overlays/upload': () => ok({ storage_path: 'old', preview_url: 'p' }) })
  const fd = form(photo)
  const init = { method: 'POST', body: fd }
  const res = await uploadFetch('/api/overlays/upload', init, { flag: undefined, fetch: f })
  assert.deepEqual(await res.json(), { storage_path: 'old', preview_url: 'p' })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, '/api/overlays/upload')
  assert.equal(calls[0].body, fd)
})

test('switch on: signed, put straight to storage, finished; the answer is the old route\'s shape', async () => {
  const { f, calls } = fakeFetch({
    '/api/uploads/direct/done': () => ok({ storage_path: 'overlays/u/k.png', preview_url: 'https://r2/read' }),
    '/api/uploads/direct': () => ok({ key: 'overlays/u/k.png', url: 'https://r2/put?sig', headers: { 'Content-Type': 'image/png' } }),
    'https://r2/put': () => new Response(null, { status: 200 }),
  })
  const res = await uploadFetch('/api/overlays/upload', { method: 'POST', body: form(photo) }, { flag: 'on', fetch: f })
  assert.equal(res.ok, true)
  assert.deepEqual(await res.json(), { storage_path: 'overlays/u/k.png', preview_url: 'https://r2/read' })
  assert.deepEqual(calls.map(c => `${c.method} ${c.url}`), ['POST /api/uploads/direct', 'PUT https://r2/put?sig', 'POST /api/uploads/direct/done'])
  assert.deepEqual(JSON.parse(calls[0].body as string), { kind: 'overlay', name: 'a.png', type: 'image/png', size: 1234 })
  assert.equal(calls[1].body, photo, 'the file itself goes to storage, not through the website')
  assert.deepEqual(calls[1].headers, { 'Content-Type': 'image/png' })
  assert.deepEqual(JSON.parse(calls[2].body as string), { kind: 'overlay', key: 'overlays/u/k.png', name: 'a.png' })
})

test('refused before signing (too big, wrong type): that answer, at once, nothing uploaded', async () => {
  const { f, calls } = fakeFetch({ '/api/uploads/direct': () => Response.json({ error: 'Photos can be up to 25 MB.' }, { status: 413 }) })
  const res = await uploadFetch('/api/overlays/upload', { method: 'POST', body: form(photo) }, { flag: 'on', fetch: f })
  assert.equal(res.status, 413)
  assert.match((await res.json()).error, /25 MB/)
  assert.equal(calls.length, 1)
})

test('the server\'s switch is off (404), the storage PUT fails (CORS), or the network drops: the old route', async () => {
  for (const answers of [
    { '/api/uploads/direct': () => new Response('{}', { status: 404 }) },
    { '/api/uploads/direct/done': () => ok({}), '/api/uploads/direct': () => ok({ key: 'k', url: 'https://r2/put', headers: {} }) },   // PUT: network error
    { '/api/uploads/direct': () => ok({ key: 'k', url: 'https://r2/put', headers: {} }), 'https://r2/put': () => new Response(null, { status: 403 }) },
    {},
  ] as Array<Record<string, () => Response>>) {
    const { f, calls } = fakeFetch({ ...answers, '/api/overlays/upload': () => ok({ storage_path: 'old' }) })
    const res = await uploadFetch('/api/overlays/upload', { method: 'POST', body: form(photo) }, { flag: 'on', fetch: f })
    assert.deepEqual(await res.json(), { storage_path: 'old' })
    assert.equal(calls.at(-1)!.url, '/api/overlays/upload')
  }
})

test('the other kinds: music, logo, font; an unknown address or no file goes the old way', async () => {
  const kinds: Record<string, string> = { '/api/audio/upload': 'music', '/api/brand-kits/logo': 'logo', '/api/brand-kits/font': 'font' }
  for (const [route, kind] of Object.entries(kinds)) {
    const { f, calls } = fakeFetch({
      '/api/uploads/direct/done': () => ok({ done: kind }),
      '/api/uploads/direct': () => ok({ key: 'k', url: 'https://r2/put', headers: {} }),
      'https://r2/put': () => new Response(null),
    })
    const res = await uploadFetch(route, { method: 'POST', body: form(photo) }, { flag: 'on', fetch: f })
    assert.deepEqual(await res.json(), { done: kind })
    assert.equal(JSON.parse(calls[0].body as string).kind, kind)
  }
  const { f, calls } = fakeFetch({ '/api/templates/assets': () => ok({ t: 1 }), '/api/overlays/upload': () => ok({ none: 1 }) })
  await uploadFetch('/api/templates/assets', { method: 'POST', body: form(photo) }, { flag: 'on', fetch: f })
  await uploadFetch('/api/overlays/upload', { method: 'POST', body: new FormData() }, { flag: 'on', fetch: f })
  assert.deepEqual(calls.map(c => c.url), ['/api/templates/assets', '/api/overlays/upload'])
})
