import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  rememberUpload, savedUploadFor, forgetUpload, pendingUploads, parseListParts, resumeMultipart, fileFingerprint,
  RESUME_STORE_KEY, RESUME_MAX_AGE_MS, type KV,
} from './resumeStore'

const MB = 1024 * 1024
const PART = 8 * MB
function memStore(): KV & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return { data, getItem: k => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v) } }
}
/** A File of `size` bytes without holding them (only name, size and date matter here) */
const bigFile = (size: number, name = 'talk.mp4', lastModified = 1_700_000_000_000) =>
  ({ name, size, lastModified, type: 'video/mp4' }) as unknown as File
const listing = (parts: Array<[number, string]>, truncated = false) =>
  `<?xml version="1.0"?><ListPartsResult><IsTruncated>${truncated}</IsTruncated>${parts.map(([n, e]) =>
    `<Part><PartNumber>${n}</PartNumber><ETag>&quot;${e}&quot;</ETag><Size>${PART}</Size></Part>`).join('')}</ListPartsResult>`

test('the same file (name, size, date) finds its saved upload; another file does not', () => {
  const store = memStore()
  const f = bigFile(40 * MB)
  rememberUpload(store, f, { key: 'raw/u1/1-a.mp4', uploadId: 'up-1' }, PART, 1000)
  assert.equal(savedUploadFor(store, f, PART, 2000)?.uploadId, 'up-1')
  assert.equal(savedUploadFor(store, bigFile(40 * MB, 'other.mp4'), PART, 2000), null)
  assert.equal(savedUploadFor(store, bigFile(41 * MB), PART, 2000), null)
  assert.equal(savedUploadFor(store, bigFile(40 * MB, 'talk.mp4', 5), PART, 2000), null)
  assert.equal(fileFingerprint(f), 'talk.mp4|41943040|1700000000000')
})

test('too old, another part size, forgotten or broken storage: nothing to resume', () => {
  const store = memStore()
  const f = bigFile(40 * MB)
  rememberUpload(store, f, { key: 'raw/u1/1-a.mp4', uploadId: 'up-1' }, PART, 0)
  assert.equal(savedUploadFor(store, f, PART, RESUME_MAX_AGE_MS + 1), null)
  assert.equal(savedUploadFor(store, f, 16 * MB, 1), null)
  forgetUpload(store, f)
  assert.equal(savedUploadFor(store, f, PART, 1), null)
  store.data.set(RESUME_STORE_KEY, '{not json')
  assert.equal(savedUploadFor(store, f, PART, 1), null)
  const throwing: KV = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') } }
  assert.doesNotThrow(() => rememberUpload(throwing, f, { key: 'k', uploadId: 'u' }, PART))
})

test('pendingUploads names the files to pick again, newest first', () => {
  const store = memStore()
  rememberUpload(store, bigFile(10 * MB, 'a.mp4'), { key: 'raw/u1/a.mp4', uploadId: '1' }, PART, 1000)
  rememberUpload(store, bigFile(20 * MB, 'b.mp4'), { key: 'raw/u1/b.mp4', uploadId: '2' }, PART, 2000)
  assert.deepEqual(pendingUploads(store, 3000).map(p => p.name), ['b.mp4', 'a.mp4'])
})

test('ListParts: part numbers and ETags (quotes kept), truncation', () => {
  const r = parseListParts(listing([[1, 'aaa'], [3, 'ccc']], true))
  assert.deepEqual([...r.parts], [[1, '"aaa"'], [3, '"ccc"']])
  assert.equal(r.truncated, true)
  assert.equal(parseListParts('<ListPartsResult><IsTruncated>false</IsTruncated></ListPartsResult>').parts.size, 0)
})

test('a tab closed at part 3 of 5: the upload carries on into the same key, only the missing parts are sent', async () => {
  const store = memStore()
  const f = bigFile(5 * PART - 1000) // 5 parts, the last one short
  rememberUpload(store, f, { key: 'raw/u1/1-a.mp4', uploadId: 'up-1' }, PART)
  const signed: Array<Record<string, unknown>> = []
  const r = await resumeMultipart({
    file: f, partSize: PART, store,
    sign: async b => { signed.push(b); return { url: 'https://r2/list?sig=1' } },
    fetch: async url => { assert.equal(url, 'https://r2/list?sig=1'); return { ok: true, text: async () => listing([[1, 'e1'], [2, 'e2'], [4, 'e4']]) } },
  })
  assert.deepEqual(signed, [{ method: 'GET', key: 'raw/u1/1-a.mp4', uploadId: 'up-1' }])
  assert.deepEqual(r, { key: 'raw/u1/1-a.mp4', uploadId: 'up-1', etags: ['"e1"', '"e2"', null, '"e4"', null] })
})

test('an upload R2 no longer has (aborted, expired): forgotten, and a fresh upload starts', async () => {
  const store = memStore()
  const f = bigFile(3 * PART)
  rememberUpload(store, f, { key: 'raw/u1/1-a.mp4', uploadId: 'gone' }, PART)
  const r = await resumeMultipart({
    file: f, partSize: PART, store,
    sign: async () => ({ url: 'https://r2/list' }),
    fetch: async () => ({ ok: false, text: async () => '<Error><Code>NoSuchUpload</Code></Error>' }),
  })
  assert.equal(r, null)
  assert.equal(savedUploadFor(store, f, PART), null)
  // nothing saved at all: no request
  let asked = false
  assert.equal(await resumeMultipart({ file: bigFile(PART, 'new.mp4'), partSize: PART, store, sign: async () => { asked = true; return {} }, fetch: async () => ({ ok: true, text: async () => '' }) }), null)
  assert.equal(asked, false)
})
