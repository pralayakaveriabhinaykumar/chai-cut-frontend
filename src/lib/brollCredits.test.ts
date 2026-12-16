import { test } from 'node:test'
import assert from 'node:assert/strict'
import { brollPhotoCredits, syncPhotoCredits } from './brollCredits'
import type { FrameSettings } from '@chai-cut/shared'

const ravi = 'Photo: Ravi Kumar · CC BY-SA 4.0 · Wikimedia Commons'
const sita = 'Photo: Sita · CC BY 4.0 · Wikimedia Commons'
const photoAlt = (ref: string, credit: string) => ({ ref, provider: 'wikimedia', kind: 'photo' as const, title: ref, thumb: '', preview: '', url: '', width: 1280, height: 960, duration: 0, credit })
const videoAlt = { ref: 'pixabay:1', provider: 'pixabay', title: 'rain', thumb: '', preview: '', url: '', width: 1280, height: 720, duration: 9 }
const frame = (items: FrameSettings['items']): FrameSettings => ({ items } as FrameSettings)

test('the credits of the photos the B-roll shows, each once, in time order — not of videos, hidden or unpicked photos', () => {
  const alts = [photoAlt('wikimedia:1', 'Ravi Kumar · CC BY-SA 4.0 · Wikimedia Commons'), videoAlt, photoAlt('wikimedia:2', 'Sita · CC BY 4.0 · Wikimedia Commons')]
  const segs = [
    { start_ms: 9000, frame: frame([{ id: 'a', lane: 1, kind: 'photo', start_ms: 9000, end_ms: 11000, image_path: 'p', broll: { query: 'q', alts, at: 0 } }]) },
    { start_ms: 3000, frame: frame([{ id: 'b', lane: 1, kind: 'photo', start_ms: 3000, end_ms: 5000, image_path: 'p', broll: { query: 'q', alts, at: 2 } }]) },
    { start_ms: 20000, frame: frame([{ id: 'c', lane: 1, kind: 'video', start_ms: 20000, end_ms: 22000, source_video_id: 'v', broll: { query: 'q', alts, at: 1 } }]) },
    { start_ms: 30000, frame: frame([{ id: 'd', lane: 1, kind: 'photo', start_ms: 30000, end_ms: 32000, image_path: 'p', hidden: true, broll: { query: 'q', alts, at: 0 } }]) },
    { start_ms: 40000, frame: frame([{ id: 'e', lane: 1, kind: 'photo', start_ms: 40000, end_ms: 42000, image_path: 'p', broll: { query: 'q', alts, at: 0 } }]) },
    { start_ms: 50000, frame: null },
  ]
  assert.deepEqual(brollPhotoCredits(segs), [sita, ravi])
})

test('the post caption keeps exactly the credits shown: a swapped-away photo\'s goes, a new one is added', () => {
  // made by the worker: caption, blank line, credit
  const made = `Nani's script choice #telugu\n\n${ravi}`
  assert.equal(syncPhotoCredits(made, [ravi]), made, 'unchanged when nothing changed')
  // swapped to another photo
  assert.equal(syncPhotoCredits(made, [sita]), `Nani's script choice #telugu\n\n${sita}`)
  // swapped to a video: the credit goes, the caption stays
  assert.equal(syncPhotoCredits(made, []), `Nani's script choice #telugu`)
  // a second photo added
  assert.equal(syncPhotoCredits(made, [ravi, sita]), `${made}\n${sita}`)
  // no caption yet
  assert.equal(syncPhotoCredits(null, [ravi]), ravi)
  assert.equal(syncPhotoCredits(null, []), null)
  // the user's own "Photo:" line (not ours) is never taken out
  assert.equal(syncPhotoCredits('Photo: me at Charminar', []), 'Photo: me at Charminar')
})

test('Unsplash credit lines are written and taken out like Commons ones (2026-12-16)', () => {
  const uns = 'Photo: Ravi Kumar · Unsplash'
  const made = `Money talk #telugu\n\n${uns}`
  assert.equal(syncPhotoCredits(made, [uns]), made)
  assert.equal(syncPhotoCredits(made, []).trim(), 'Money talk #telugu')
  assert.equal(syncPhotoCredits(made, [sita]), `Money talk #telugu\n\n${sita}`)
  // a line the user wrote is never taken out
  assert.ok(syncPhotoCredits('Shot on Unsplash', []).includes('Shot on Unsplash'))
})
