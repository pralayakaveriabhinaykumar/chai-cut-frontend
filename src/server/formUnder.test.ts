import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bytesUnder, formUnder } from './formUnder'

type Refused = Error & { status?: number; code?: string }
const PIECE = 64 * 1024
/** A request that never ends unless it is stopped, and how much of it was read */
function endless(length?: number) {
  const seen = { pieces: 0, stopped: false }
  const body = new ReadableStream<Uint8Array>({ pull: c => { seen.pieces++; c.enqueue(new Uint8Array(PIECE)) }, cancel: () => { seen.stopped = true } }, { highWaterMark: 0 })
  return { seen, req: new Request('http://x.test/', { method: 'POST', body, headers: { 'content-type': 'multipart/form-data; boundary=b', ...(length ? { 'content-length': String(length) } : {}) }, duplex: 'half' } as RequestInit) }
}

for (const [name, read] of [['a form', formUnder], ['a file', bytesUnder]] as const) {
  test(`${name}: one that says it is too big is refused before a byte is read`, async () => {
    const { seen, req } = endless(1024 * 1024 * 1024)
    await assert.rejects(read(req, 1024 * 1024, 'Too big.', 413), (e: Refused) => e.status === 413 && e.code === 'too_large' && e.message === 'Too big.')
    assert.equal(seen.pieces, 0)
  })
  test(`${name}: one that does not say is stopped once it passes the limit`, async () => {
    const { seen, req } = endless()
    await assert.rejects(read(req, 1024 * 1024, 'Too big.'), (e: Refused) => e.status === 400)
    assert.ok(seen.pieces <= 18, `${seen.pieces} pieces read`)
    assert.equal(seen.stopped, true)
  })
}

test('one that fits arrives whole', async () => {
  const form = new FormData(); form.append('file', new File([new Uint8Array(3000).fill(7)], 'a.png', { type: 'image/png' })); form.append('fit', 'contain')
  const got = await formUnder(new Request('http://x.test/', { method: 'POST', body: form }), 10_000, 'x'), file = got!.get('file') as File
  assert.deepEqual([file.name, file.type, file.size, got!.get('fit')], ['a.png', 'image/png', 3000, 'contain'])
  assert.deepEqual([...(await bytesUnder(new Request('http://x.test/', { method: 'POST', body: new Uint8Array([1, 2, 3]) }), 3, 'x'))!], [1, 2, 3])
  assert.equal(await formUnder(new Request('http://x.test/', { method: 'POST', body: 'not a form' }), 100, 'x'), null)
})
