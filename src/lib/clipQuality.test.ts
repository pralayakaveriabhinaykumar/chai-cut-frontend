import { test } from 'node:test'
import assert from 'node:assert/strict'
import { qualityQuestion, qualityQuestionWords, qualityChoiceWords } from './clipQuality'

// The question before Make my clips on a low-quality video (user, 2026-12-19): when it is asked and what it says.
//   npx tsx --test src/lib/clipQuality.test.ts

test('480p and below: Split and Trio both lack sharpness', () => {
  for (const [w, h] of [[640, 360], [854, 480], [960, 540], [640, 480]]) {
    assert.equal(qualityQuestion({ width: w, height: h })?.lacks, 'split', `${w}x${h}`)
  }
  assert.equal(qualityQuestion({ width: 854, height: 480 })?.label, '480p')
})

test('720p and 900p: asked about three rows only', () => {
  assert.deepEqual(qualityQuestion({ width: 1280, height: 720 }), { label: '720p', lacks: 'trio', bars: false })
  assert.equal(qualityQuestion({ width: 1600, height: 900 })?.lacks, 'trio')
})

test('1080p and above: nothing to ask', () => {
  assert.equal(qualityQuestion({ width: 1920, height: 1080 }), null)
  assert.equal(qualityQuestion({ width: 3840, height: 2160 }), null)
})

test('portrait, square or unknown size: nothing to ask (always Vertical / not known)', () => {
  assert.equal(qualityQuestion({ width: 480, height: 854 }), null)
  assert.equal(qualityQuestion({ width: 1080, height: 1920 }), null)
  assert.equal(qualityQuestion({ width: 720, height: 720 }), null)
  assert.equal(qualityQuestion(null), null)
  assert.equal(qualityQuestion({ width: 0, height: 0 }), null)
})

test('black bars: the picture inside them decides', () => {
  // a 4:3 picture in a 1080p file (bars on the sides): 1440 px across — no Trio
  const q = qualityQuestion({ width: 1920, height: 1080 }, { x: 0.125, y: 0, w: 0.75, h: 1 })
  assert.deepEqual(q, { label: '1080p', lacks: 'trio', bars: true })
  // a 4:3 picture in a 720p file: 960 px across — no Split either
  assert.equal(qualityQuestion({ width: 1280, height: 720 }, { x: 0.125, y: 0, w: 0.75, h: 1 })?.lacks, 'split')
  // thin bars that are only an edge don't count
  assert.equal(qualityQuestion({ width: 1920, height: 1080 }, { x: 0, y: 0, w: 1, h: 1 }), null)
})

test('the words', () => {
  const low = qualityQuestionWords({ label: '480p', lacks: 'split', bars: false })
  assert.match(low.title, /480p/)
  assert.equal(low.sharp, 'Keep it sharp')
  assert.equal(low.anyway, 'Use split layouts anyway')
  const mid = qualityQuestionWords({ label: '720p', lacks: 'trio', bars: false })
  assert.equal(mid.anyway, 'Use three rows anyway')
  assert.match(qualityQuestionWords({ label: '1080p', lacks: 'trio', bars: true }).title, /black bars/)
  assert.equal(qualityChoiceWords({ label: '480p', lacks: 'split', bars: false }, false), '480p video · kept sharp, no split layouts')
  assert.equal(qualityChoiceWords({ label: '480p', lacks: 'split', bars: false }, true), '480p video · split layouts on, may look blurry')
})
