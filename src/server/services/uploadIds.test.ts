import { test } from 'node:test'
import assert from 'node:assert/strict'
import { saveUploadId } from './uploadIds'

// Spec 015 T044: the upload id is kept on the video row; never fails the upload.
const ID = '0123abcd-1111-4222-8333-444455556666'

test('no id (an old browser, a phone app): nothing written, nothing logged', async () => {
  const calls: unknown[] = []
  await saveUploadId('v1', null, 'upload', { write: async (...a) => { calls.push(a) }, log: m => calls.push(m) })
  assert.equal(calls.length, 0)
})

test('an id: written on the video and one log line with its tag', async () => {
  const writes: Array<[string, string]> = []
  const logs: string[] = []
  await saveUploadId('v1', ID, 'upload', { write: async (v, u) => { writes.push([v, u]) }, log: m => logs.push(m) })
  assert.deepEqual(writes, [['v1', ID]])
  assert.match(logs.join('\n'), /\[u:0123abcd\] video v1/)
})

test('a failed write (column missing, database down) never throws', async () => {
  const errs: string[] = []
  await saveUploadId('v1', ID, 'link', { write: async () => { throw new Error('column "upload_id" does not exist') }, log: () => {}, warn: m => errs.push(m) })
  assert.match(errs.join('\n'), /not kept/)
})
