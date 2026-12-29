import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fingerprintOf, FINGERPRINT_PART } from './fingerprint'
import { checkDeviceResult } from './validate'

/** A made-up file: `size` bytes of a repeatable pattern */
const file = (size: number, seed = 7) => {
  const b = new Uint8Array(size)
  let x = seed
  for (let i = 0; i < size; i++) { x = (x * 1103515245 + 12345) >>> 0; b[i] = x >>> 24 }
  return new Blob([b])
}
const changed = async (blob: Blob, at: number) => {
  const b = new Uint8Array(await blob.arrayBuffer())
  b[at] ^= 1
  return new Blob([b])
}

test('the same file gives the same fingerprint (SHA-256 hex, size, length)', async () => {
  const f = file(3 * FINGERPRINT_PART + 123)
  const a = await fingerprintOf(f, 61_000)
  const b = await fingerprintOf(file(3 * FINGERPRINT_PART + 123), 61_000)
  assert.deepEqual(a, b)
  assert.match(a.hash, /^[0-9a-f]{64}$/)
  assert.equal(a.size, 3 * FINGERPRINT_PART + 123)
  assert.equal(a.duration_ms, 61_000)
})

test('a changed byte in the first or last MB, another size or another length: a new fingerprint', async () => {
  const size = 3 * FINGERPRINT_PART + 123
  const f = file(size)
  const base = (await fingerprintOf(f, 61_000)).hash
  assert.notEqual((await fingerprintOf(await changed(f, 10), 61_000)).hash, base)
  assert.notEqual((await fingerprintOf(await changed(f, size - 10), 61_000)).hash, base)
  assert.notEqual((await fingerprintOf(file(size + 1), 61_000)).hash, base)
  assert.notEqual((await fingerprintOf(f, 61_040)).hash, base)
})

test('a small file is read whole (first and last MB overlap)', async () => {
  const f = file(5000)
  const base = (await fingerprintOf(f, 2000)).hash
  assert.notEqual((await fingerprintOf(await changed(f, 2500), 2000)).hash, base)
})

test('only the first and last MB are read (a byte changed in the middle of a big file is not seen; size + length + ends are the check)', async () => {
  const size = 3 * FINGERPRINT_PART
  const f = file(size)
  assert.equal((await fingerprintOf(await changed(f, Math.floor(size / 2)), 61_000)).hash, (await fingerprintOf(f, 61_000)).hash)
})

test('the result passes the endpoint check', async () => {
  const data = await fingerprintOf(file(4096), 60_000)
  assert.equal(checkDeviceResult({ task: 'fingerprint', version: 1, data }, 60_300, '11111111-2222-4333-8444-555555555555').ok, true)
})
