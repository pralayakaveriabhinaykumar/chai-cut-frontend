import { test } from 'node:test'
import assert from 'node:assert/strict'
import { earlyUploadOn, earlyStarted, earlyProgress, earlyDone, earlyCancelled } from './earlyUpload'
import { localUploadOf, whenUploaded, setUrlApiForTests, resetLocalFilesForTests } from './localFiles'

setUrlApiForTests({ createObjectURL: () => 'blob:t', revokeObjectURL: () => {} })

test('switch unset (or editor B-roll): the upload hook takes none of the new steps', () => {
  assert.equal(earlyUploadOn(false, undefined), false)
  assert.equal(earlyUploadOn(false, ''), false)
  assert.equal(earlyUploadOn(false, 'off'), false)
  assert.equal(earlyUploadOn(true, 'on'), false)
  assert.equal(earlyUploadOn(false, 'on'), true)
})

test('started → progress → done: the clip board sees the file, an Export pressed at 64 % runs at the end', () => {
  resetLocalFilesForTests()
  const f = new File([new Uint8Array(8)], 'talk.mp4', { type: 'video/mp4' })
  earlyStarted(f, { key: 'raw/u1/a.mp4', uploadId: 'up' }, 8 * 1024 * 1024)
  earlyProgress('raw/u1/a.mp4', 64.2)
  assert.equal(localUploadOf('raw/u1/a.mp4')?.progress, 64)
  let exported = 0
  whenUploaded('raw/u1/a.mp4', () => { exported++ })
  earlyProgress('raw/u1/a.mp4', 100) // (the parts are in, ingest/complete not answered yet: still waiting)
  assert.equal(localUploadOf('raw/u1/a.mp4')?.progress, 99)
  assert.equal(exported, 0)
  earlyDone(f, 'raw/u1/a.mp4')
  assert.equal(exported, 1)
})

test('cancel forgets the file', () => {
  resetLocalFilesForTests()
  const f = new File([new Uint8Array(8)], 'talk.mp4')
  earlyStarted(f, { key: 'raw/u1/b.mp4', uploadId: 'up' }, 8 * 1024 * 1024)
  earlyCancelled(f, 'raw/u1/b.mp4')
  assert.equal(localUploadOf('raw/u1/b.mp4'), null)
  assert.doesNotThrow(() => earlyCancelled(null, null))
})
