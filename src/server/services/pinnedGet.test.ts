import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import zlib from 'node:zlib'
import dns from 'node:dns/promises'
import type { AddressInfo } from 'node:net'
import { pinnedGet } from './pinnedGet'
import { fetchSafe } from './brandFromLink'

const serve = async (on: http.RequestListener) => {
  const s = http.createServer(on)
  await new Promise<void>(r => s.listen(0, '127.0.0.1', r))
  return { port: (s.address() as AddressInfo).port, close: () => { s.closeAllConnections(); s.close() } }
}
const text = async (b: AsyncIterable<Uint8Array>) => { const c = []; for await (const x of b) c.push(x); return Buffer.concat(c).toString() }

test('goes to the address that was checked, whatever the name says now; the site still sees its own name', async () => {
  const s = await serve((req, res) => res.end(`host ${req.headers.host}`))
  // (this name does not exist: looking it up again would fail)
  const r = await pinnedGet(new URL(`http://brand.invalid:${s.port}/`), '127.0.0.1', {}, 3000)
  assert.equal(await text(r.body), `host brand.invalid:${s.port}`)
  s.close()
})

test('a packed page is unpacked; a redirect is handed back, not followed; a site that never answers is given up on', async () => {
  const s = await serve((req, res) => {
    if (req.url === '/go') return void res.writeHead(302, { location: 'http://127.0.0.1/' }).end()
    if (req.url === '/slow') return
    res.writeHead(200, { 'content-encoding': 'gzip' }).end(zlib.gzipSync('hello'))
  })
  const get = (path: string, ms = 3000) => pinnedGet(new URL(`http://brand.invalid:${s.port}${path}`), '127.0.0.1', {}, ms)
  assert.equal(await text((await get('/')).body), 'hello')
  assert.equal((await get('/go')).status, 302)
  await assert.rejects(get('/slow', 200))
  s.close()
})

test('a name that leads inside is refused before anything is asked of it', async t => {
  let asked = 0
  const s = await serve((_q, res) => { asked++; res.end('inside') })
  t.mock.method(dns, 'lookup', async () => [{ address: '127.0.0.1', family: 4 }])
  await assert.rejects(fetchSafe('http://inside.example/', 1000, '*/*'), (e: { status?: number }) => e.status === 400)
  for (const u of ['http://169.254.169.254/latest', 'http://[fd12::1]/', 'http://localhost/', 'http://x.railway.internal/', 'file:///etc/passwd']) await assert.rejects(fetchSafe(u, 1000, '*/*'), (e: { status?: number }) => e.status === 400, u)
  assert.equal(asked, 0)
  s.close()
})
