import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkPhotoFile, MAX_PHOTO_BYTES } from './overlays'
import { DIRECT_LIMITS } from './directUploads'

const refused = (n: string, t: string, s: number) => { try { checkPhotoFile(n, t, s); return null } catch (e) { return (e as { status?: number }).status } }

test('a photo for a clip: any picture up to 25 MB, as the direct upload takes', () => {
  assert.equal(MAX_PHOTO_BYTES, DIRECT_LIMITS.overlay)
  for (const [n, t, want] of [['a.jpg', 'image/jpeg', 'image/jpeg'], ['a.gif', 'image/gif', 'image/gif'], ['IMG.HEIC', '', 'image/heic'], ['a', 'image/png', 'image/png']] as const) assert.equal(checkPhotoFile(n, t, 10), want)
  assert.equal(refused('a.png', 'image/png', MAX_PHOTO_BYTES), null)
})
test('too big, empty, or not a picture is refused; an SVG can carry script', () => {
  assert.equal(refused('a.png', 'image/png', MAX_PHOTO_BYTES + 1), 413)
  assert.equal(refused('a.png', 'image/png', 0), 400)
  for (const [n, t] of [['a.html', 'text/html'], ['a.mp4', 'video/mp4'], ['a.svg', 'image/svg+xml'], ['a.svg', 'image/png'], ['a', '']]) assert.equal(refused(n, t, 10), 415, n)
})
