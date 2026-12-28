import { test } from 'node:test'
import assert from 'node:assert/strict'
import { REEL_FOLDER, REEL_MAX_BYTES, REEL_MAX_MS, checkReelFile, reelTemplatesOn, reelUploadKey, ownsUploadKey, isReelKey } from './reelTemplateRules'

const MB = 1024 * 1024

test('a reel of exactly 200 MB passes, one byte more is refused with what to do', () => {
  assert.equal(REEL_MAX_BYTES, 200 * MB)
  assert.equal(checkReelFile({ name: 'reel.mp4', size: 200 * MB }), null)
  assert.match(checkReelFile({ name: 'reel.mp4', size: 200 * MB + 1 }) ?? '', /200 MB.*smaller/)
})

test('a reel of exactly 3 minutes passes, 181 s is refused', () => {
  assert.equal(REEL_MAX_MS, 180_000)
  assert.equal(checkReelFile({ name: 'reel.mp4', size: MB, duration_ms: 180_000 }), null)
  assert.match(checkReelFile({ name: 'reel.mp4', size: MB, duration_ms: 181_000 }) ?? '', /3 minutes/)
})

test('no length known passes (the worker checks it again)', () => {
  assert.equal(checkReelFile({ name: 'reel.mov', size: MB }), null)
})

test('a photo is refused, a video in capitals passes, a video the browser names by its type passes', () => {
  assert.match(checkReelFile({ name: 'photo.jpg', size: MB, type: 'image/jpeg' }) ?? '', /isn't a video/)
  assert.equal(checkReelFile({ name: 'reel.MP4', size: MB }), null)
  assert.equal(checkReelFile({ name: 'download', size: MB, type: 'video/mp4' }), null)
  assert.equal(checkReelFile({ name: 'clip.mkv', size: MB }), null)
})

test('an empty file or no name is refused', () => {
  assert.ok(checkReelFile({ name: 'reel.mp4', size: 0 }))
  assert.ok(checkReelFile({ name: '', size: MB }))
})

test('the switch is on only for "on"', () => {
  assert.equal(reelTemplatesOn({ REEL_TEMPLATES: 'on' }), true)
  for (const v of [undefined, '', 'off', 'ON', 'true', '1', ' on']) assert.equal(reelTemplatesOn({ REEL_TEMPLATES: v }), false, String(v))
})

test('a reel is stored in the user\'s own reel folder, never with their videos or the Templates tool\'s icons', () => {
  assert.equal(REEL_FOLDER, 'template-reels/')
  const k = reelUploadKey('u1', '.mp4', 1700000000000, 'abcd1234')
  assert.equal(k, 'template-reels/u1/1700000000000-abcd1234.mp4')
  assert.equal(isReelKey(k), true)
  assert.equal(isReelKey('raw/u1/1-a.mp4'), false)
  assert.equal(isReelKey('templates/icons/star-v1.png'), false)   // templateAssets.ts: the Templates tool's icons
})

test('later parts of an upload: only the user\'s own videos or reels, never another user\'s or a path that climbs out', () => {
  assert.equal(ownsUploadKey('u1', 'raw/u1/1-a.mp4'), true)
  assert.equal(ownsUploadKey('u1', 'template-reels/u1/1-a.mp4'), true)
  assert.equal(ownsUploadKey('u1', 'template-reels/u2/1-a.mp4'), false)
  assert.equal(ownsUploadKey('u1', 'raw/u2/1-a.mp4'), false)
  assert.equal(ownsUploadKey('u1', 'template-reels/u1/../u2/1-a.mp4'), false)
  assert.equal(ownsUploadKey('u1', 'template-reels/u10/1-a.mp4'), false)
  assert.equal(ownsUploadKey('u1', 'templates/u1/1-a.mp4'), false)
  assert.equal(ownsUploadKey('icons', 'templates/icons/star-v1.png'), false)
  assert.equal(ownsUploadKey('u1', 'overlays/u1/a.png'), false)
  assert.equal(ownsUploadKey('u1', 42 as unknown as string), false)
})
