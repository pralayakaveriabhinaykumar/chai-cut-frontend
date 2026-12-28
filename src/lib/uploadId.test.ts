import { test } from 'node:test'
import assert from 'node:assert/strict'
import { newUploadId, uploadIdHeaders, parseUploadId, uploadTag, UPLOAD_ID_HEADER } from './uploadId'

// Spec 015 T044: one id per upload, made in the browser at pick, sent as x-upload-id, kept on the video row.

test('a new upload id is a uuid, different each time', () => {
  const a = newUploadId(), b = newUploadId()
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
  assert.notEqual(a, b)
})

test('the header is sent only when there is an id', () => {
  assert.equal(UPLOAD_ID_HEADER, 'x-upload-id')
  assert.deepEqual(uploadIdHeaders(null), {})
  assert.deepEqual(uploadIdHeaders(undefined), {})
  const id = newUploadId()
  assert.deepEqual(uploadIdHeaders(id), { 'x-upload-id': id })
})

test('the server keeps only a well-formed id (anything else is none, never an error)', () => {
  const id = newUploadId()
  assert.equal(parseUploadId(id), id)
  assert.equal(parseUploadId(id.toUpperCase()), id)
  assert.equal(parseUploadId(null), null)
  assert.equal(parseUploadId(''), null)
  assert.equal(parseUploadId('x'.repeat(36)), null)
  assert.equal(parseUploadId(`${id}'; DROP TABLE videos; --`), null)
})

test('log tag: [u:<first 8>], or [u:none]', () => {
  assert.equal(uploadTag('0123abcd-0000-4000-8000-000000000000'), '[u:0123abcd]')
  assert.equal(uploadTag(null), '[u:none]')
})
