import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import {
  registerLocalFile, setUploadProgress, markUploaded, markLocalFileLost, forgetLocalFile, localUploadOf, localUrlOf,
  whenUploaded, subscribeLocalFiles, setUrlApiForTests, resetLocalFilesForTests, clipsEarlyClientOn,
} from './localFiles'

const made: string[] = []
const revoked: string[] = []
setUrlApiForTests({
  createObjectURL: () => { const u = `blob:test/${made.length + 1}`; made.push(u); return u },
  revokeObjectURL: u => { revoked.push(u) },
})
beforeEach(() => { resetLocalFilesForTests(); made.length = 0; revoked.length = 0 })
const file = (name = 'talk.mp4') => new File([new Uint8Array(16)], name, { type: 'video/mp4' })
const KEY = 'raw/u1/123-abcd.mp4'

test('switch: only NEXT_PUBLIC_CLIPS_BEFORE_UPLOAD=on fills the registry', () => {
  assert.equal(clipsEarlyClientOn(undefined), false)
  assert.equal(clipsEarlyClientOn(''), false)
  assert.equal(clipsEarlyClientOn('on'), true)
})

test('nothing registered: no upload, no URL, nothing queued', () => {
  assert.equal(localUploadOf(KEY), null)
  assert.equal(localUrlOf(KEY), null)
  let ran = false
  assert.equal(whenUploaded(KEY, () => { ran = true }).queued, false)
  assert.equal(ran, false)
})

test('a registered file: progress moves, the URL is made once on first ask', () => {
  const f = file()
  registerLocalFile(KEY, f)
  assert.equal(made.length, 0, 'no object URL until a player asks')
  setUploadProgress(KEY, 63.7)
  assert.deepEqual({ ...localUploadOf(KEY), file: undefined }, { key: KEY, file: undefined, progress: 63, done: false, lost: false })
  assert.equal(localUploadOf(KEY)!.file, f)
  const u = localUrlOf(KEY)
  assert.equal(u, 'blob:test/1')
  assert.equal(localUrlOf(KEY), u)
  assert.equal(made.length, 1)
})

test('an Export pressed mid-upload runs once when the upload is in, not before', () => {
  registerLocalFile(KEY, file())
  setUploadProgress(KEY, 64)
  let runs = 0
  assert.equal(whenUploaded(KEY, () => { runs++ }).queued, true)
  setUploadProgress(KEY, 99)
  assert.equal(runs, 0)
  markUploaded(KEY)
  assert.equal(runs, 1)
  markUploaded(KEY)
  assert.equal(runs, 1, 'once')
  assert.equal(localUploadOf(KEY)!.done, true)
  assert.equal(localUploadOf(KEY)!.progress, 100)
  // after the upload: runs at once
  whenUploaded(KEY, () => { runs++ })
  assert.equal(runs, 2)
})

test('a queued action can be taken back; one that throws does not stop the others', () => {
  registerLocalFile(KEY, file())
  let a = 0, b = 0
  const first = whenUploaded(KEY, () => { a++ })
  whenUploaded(KEY, () => { throw new Error('boom') })
  whenUploaded(KEY, () => { b++ })
  first.cancel()
  const warn = console.warn; console.warn = () => {}
  try { markUploaded(KEY) } finally { console.warn = warn }
  assert.equal(a, 0)
  assert.equal(b, 1)
})

test('a lost file (moved or renamed) stops local playback; cancel forgets it and lets the URL go', () => {
  registerLocalFile(KEY, file())
  const u = localUrlOf(KEY)!
  markLocalFileLost(KEY)
  assert.equal(localUrlOf(KEY), null)
  assert.deepEqual(revoked, [u])
  registerLocalFile('raw/u1/other.mp4', file('b.mp4'))
  const u2 = localUrlOf('raw/u1/other.mp4')!
  forgetLocalFile('raw/u1/other.mp4')
  assert.equal(localUploadOf('raw/u1/other.mp4'), null)
  assert.ok(revoked.includes(u2))
})

test('listeners hear every change', () => {
  let n = 0
  const off = subscribeLocalFiles(() => { n++ })
  registerLocalFile(KEY, file())
  setUploadProgress(KEY, 10)
  setUploadProgress(KEY, 10) // (no change: no call)
  markUploaded(KEY)
  off()
  setUploadProgress(KEY, 50)
  assert.equal(n, 3)
})
