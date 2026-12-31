import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkFile, clock, fillPlaces, nextStep, whenText } from './plan'

const places = [
  { id: 'picture-1', kind: 'picture' as const, label: 'Your picture 1' }, { id: 'picture-2', kind: 'picture' as const, label: 'Your picture 2' },
  { id: 'clip-1', kind: 'clip' as const, label: 'Your clip 1' }, { id: 'clip-2', kind: 'clip' as const, label: 'Your clip 2' }, { id: 'logo-1', kind: 'logo' as const, label: 'Your logo' },
]
const put = (names: string[], taken: string[] = []) => { const r = fillPlaces(places, new Set(taken), names); return [r.put.map(p => `${names[p.file]}>${p.place}`).join(' '), r.left] }

test('photos fill the picture places first, then the clips; videos only the clips', () => {
  assert.deepEqual(put(['a.jpg', 'b.MP4', 'c.png', 'd.webp']), ['a.jpg>picture-1 b.MP4>clip-1 c.png>picture-2 d.webp>clip-2', 0])
})
test('places that are filled stay as they are, the logo is never filled by Add many, and the rest is counted', () => {
  assert.deepEqual(put(['a.jpg', 'b.jpg', 'c.mov'], ['picture-1', 'picture-2', 'clip-1']), ['a.jpg>clip-2', 2])
  assert.deepEqual(put(['notes.pdf']), ['', 1])
})
test('a file that cannot go there is told in plain words', () => {
  assert.equal(checkFile(places[0], 'x.HEIC', 10), 'Your picture 1 needs a photo (JPG, PNG or WEBP).')
  assert.equal(checkFile(places[4], 'logo.mp4', 10), 'Your logo needs a photo (JPG, PNG or WEBP).')
  assert.equal(checkFile(places[2], 'x.pdf', 10), 'Your clip 1 needs a video or a photo (MP4, MOV, JPG or PNG).')
  assert.equal(checkFile(null, 'x.jpg', 10), 'Please add a video here (MP4 or MOV).')
  assert.equal(checkFile(null, 'x.mov', 501 * 1024 * 1024), 'This file is bigger than 500 MB. Please add a smaller one.')
  assert.equal(checkFile(places[2], 'My Clip.v2.MOV', 10), null)
})
test('the main button always says the next step', () => {
  assert.equal(nextStep({ video: false, sending: false, words: 'none' }).act, 'video')
  assert.equal(nextStep({ video: true, sending: true, words: 'none' }).act, 'words')
  assert.equal(nextStep({ video: true, sending: false, words: 'reading' }).act, 'words')
  assert.equal(nextStep({ video: true, sending: false, words: 'failed' }).act, 'words')
  assert.equal(nextStep({ video: true, sending: false, words: 'ready' }).act, 'make')
  assert.equal(nextStep({ video: true, sending: true, words: 'ready' }).act, null)   // (a picture is still on its way)
})
test('times read as a person says them', () => {
  assert.equal(clock(26.6), '0:26'); assert.equal(clock(75), '1:15')
  const now = new Date(2026, 11, 31, 18, 0).getTime()
  assert.equal(whenText(new Date(2026, 11, 31, 17, 26).getTime(), now), 'Today, 5:26 pm')
  assert.equal(whenText(new Date(2026, 11, 30, 0, 5).getTime(), now), 'Yesterday, 12:05 am')
  assert.equal(whenText(new Date(2026, 11, 29, 12, 0).getTime(), now), '29 Dec, 12:00 pm')
})
