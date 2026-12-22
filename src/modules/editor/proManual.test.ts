// Hand edits kept through a chat change (spec 008 stage 7): the clip as it is now vs as the Pro edit made it, written
// as the worker's `manual` (by elements.json's numbers)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { manualFromClip, type ClipState, type Elements } from './proManual'

const MAIN = 'main'
const el: Elements = {
  caption_language: 'native',
  captions: [
    { from: 0, to: 4, start_ms: 150, end_ms: 1270, text: 'hi my name is narasimha' },
    { from: 5, to: 9, start_ms: 1630, end_ms: 2390, text: 'and i am final year' },
  ],
  graphics: [
    { n: 0, template: 'logos', start_ms: 14793, end_ms: 21033, placed: true, off: false, fields: [{ path: 'title', label: 'Title', value: 'Tech Stack' }] },
    { n: 1, template: 'side_card', start_ms: 25505, end_ms: 30185, placed: true, off: false, fields: [{ path: 'lines.0.text', label: 'Text 1', value: 'Skin Care E-Commerce' }] },
    { n: 2, template: 'steps', start_ms: 38313, end_ms: 44533, placed: false, off: false, fields: [] },
  ],
  broll: [
    { n: 0, start_ms: 2450, end_ms: 6010, idea: 'circuit', kind: 'gen', off: false },
    { n: 1, start_ms: 9737, end_ms: 12537, idea: 'laptop', kind: 'gen', off: false },
    { n: 3, start_ms: 30472, end_ms: 33772, idea: 'never placed', kind: 'stock', off: false },
  ],
  music: { on: true, mood: 'driving', volume_db: null },
  end_card: { text: 'THANK YOU', subtitle: 'FULL STACK DEVELOPER', cta: '' },
}
const phrase = (at: number, until: number, words: [string, number][]) => ({ at, until, words: words.map(([text, a]) => ({ text, at: a })) })
const caption = (id: string, start: number, phrases: ReturnType<typeof phrase>[], edited = false) =>
  ({ id, start_ms: start, end_ms: start + 6000, graphic: { v: 1, edited, spec: { template: 'type', data: { layer: 'front', phrases } } } })
const card = (id: string, start: number, data: Record<string, unknown>, edited = false) =>
  ({ id, start_ms: start, end_ms: start + 4680, graphic: { v: 1, edited, spec: { template: 'side_card', data } } })
const scenePart = (id: string, start: number, end: number, template: string, data: Record<string, unknown>, edited = false) =>
  ({ id, start_ms: start, end_ms: end, video_offset_ms: null, crop_boxes: [{ source_video_id: `scene-${template}`, source_offset_ms: 0, graphic: { v: 1, edited, spec: { template, data } } }] })
const shot = (id: string, start: number, end: number, video: string) => ({ id, start_ms: start, end_ms: end, video_offset_ms: null, crop_boxes: [{ source_video_id: video, source_offset_ms: 0 }] })
const main = (start: number, end: number) => ({ id: `m${start}`, start_ms: start, end_ms: end, video_offset_ms: null, crop_boxes: [{ source_video_id: null, source_offset_ms: start }] })
const music = (path: string, volume: number, muted = false) => ({ storage_path: path, start_ms: 0, end_ms: 107933, volume, muted })
const sfx = (at: number, volume: number, muted = false) => ({ storage_path: `pro_edits/x/edit/${at}_page-turn.wav`, start_ms: at, end_ms: at + 1500, volume, muted })

const made: ClipState = {
  overlays: [
    caption('c1', 0, [phrase(150, 950, [['hi', 150], ['my', 590], ['name', 690], ['is', 830]]), phrase(1000, 1270, [['narasimha', 1000]]),
      phrase(1630, 2390, [['and', 1630], ['i', 1800], ['am', 1900], ['final', 2000], ['year', 2200]])]),
    card('card1', 25505, { lines: [{ text: 'Skin Care E-Commerce' }] }),
  ],
  segments: [main(0, 108000), shot('b1', 2600, 6010, 'gen0'), shot('b2', 9737, 12537, 'gen1'),
    scenePart('s1', 14793, 17100, 'logos', { title: 'Tech Stack' }), scenePart('s2', 17100, 21033, 'logos', { title: 'Tech Stack' }),
    scenePart('e1', 105733, 107933, 'endcard', { text: 'THANK YOU', subtitle: 'FULL STACK DEVELOPER', cta: '' })],
  audio: [music('pro_edits/x/edit/66_jazz.mp3', 0.038), sfx(14733, 0.229), sfx(25445, 0.211)],
}
const opts = { mainVideoId: MAIN, keyOf: (id: string) => (id.startsWith('stock') ? `raw/u1/${id}.mp4` : null), userId: 'u1' }

test('nothing changed: nothing to keep', () => {
  const r = manualFromClip(el, made, structuredClone(made), opts)
  assert.deepEqual(r.manual, {})
  assert.deepEqual(r.notKept, [])
})

test('a caption fixed: the elements line it falls in, with all the words now said there (lines split differently)', () => {
  const now = structuredClone(made)
  now.overlays[0] = caption('c1', 0, [phrase(150, 950, [['hi', 150], ['my', 590], ['name', 690], ['is', 830]]), phrase(1000, 1270, [['Narasimha', 1000], ['Mallela', 1000]]),
    phrase(1630, 2390, [['and', 1630], ['i', 1800], ['am', 1900], ['final', 2000], ['year', 2200]])], true)
  const r = manualFromClip(el, made, now, opts)
  assert.deepEqual(r.manual.captions, [{ from: 0, to: 4, text: 'hi my name is Narasimha Mallela' }])
})

test('a card\'s words changed and a split screen\'s title: by the elements numbers; the end card\'s lines', () => {
  const now = structuredClone(made)
  now.overlays[1] = card('card1', 25505, { lines: [{ text: 'Skin Care Shop' }] }, true)
  now.segments[3] = scenePart('s1', 14793, 17100, 'logos', { title: 'My Stack' }, true)
  now.segments[4] = scenePart('s2', 17100, 21033, 'logos', { title: 'My Stack' }, true)
  now.segments[5] = scenePart('e1', 105733, 107933, 'endcard', { text: 'THANKS', subtitle: 'FULL STACK DEVELOPER', cta: '' }, true)
  const r = manualFromClip(el, made, now, opts)
  assert.deepEqual(r.manual.graphics, [{ n: 0, fields: { title: 'My Stack' } }, { n: 1, fields: { 'lines.0.text': 'Skin Care Shop' } }])
  assert.deepEqual(r.manual.end_card, { text: 'THANKS' })
})

test('a card removed: off; a graphic the edit never placed is not "removed"', () => {
  const now = structuredClone(made)
  now.overlays.splice(1, 1)
  const r = manualFromClip(el, made, now, opts)
  assert.deepEqual(r.manual.graphics, [{ n: 1, off: true }])
})

test('B-roll removed / swapped for a stock clip: by the elements numbers; a shot never placed is left alone', () => {
  const now = structuredClone(made)
  now.segments = now.segments.filter(s => s.id !== 'b1')
  now.segments = now.segments.map(s => (s.id === 'b2' ? shot('b2', 9737, 12537, 'stock-pixabay-3188') : s))
  const r = manualFromClip(el, made, now, opts)
  assert.deepEqual(r.manual.broll, [{ n: 0, off: true }, { n: 1, off: false, own_key: 'raw/u1/stock-pixabay-3188.mp4' }])
})

test('music: off, louder (dB from the level it was made at), another song; sounds off and quieter', () => {
  let now = structuredClone(made)
  now.audio[0] = music('pro_edits/x/edit/66_jazz.mp3', 0.038, true)
  assert.deepEqual(manualFromClip(el, made, now, opts).manual.music, { on: false })
  now = structuredClone(made)
  now.audio[0] = music('pro_edits/x/edit/66_jazz.mp3', 0.076)
  assert.deepEqual(manualFromClip(el, made, now, opts).manual.music, { adjust_db: 6 })
  now = structuredClone(made)
  now.audio[0] = music('audio/u1/abc--Bubblegum-Pop.mp3', 0.038)
  assert.deepEqual(manualFromClip(el, made, now, opts).manual.music, { file_key: 'audio/u1/abc--Bubblegum-Pop.mp3' })
  now = structuredClone(made)
  now.audio[1] = sfx(14733, 0.229, true); now.audio[2] = sfx(25445, 0.211, true)
  assert.deepEqual(manualFromClip(el, made, now, opts).manual.sounds, { on: false })
  now = structuredClone(made)
  now.audio[1] = sfx(14733, 0.1145); now.audio[2] = sfx(25445, 0.1055)
  assert.deepEqual(manualFromClip(el, made, now, opts).manual.sounds, { adjust_db: -6 })
})

test('what a chat change cannot carry is said, not silently dropped', () => {
  const now = structuredClone(made)
  // (a song from someone else's storage, a B-roll clip not in this account's videos, a colour change)
  now.audio[0] = music('audio/other/x.mp3', 0.038)
  now.segments = now.segments.map(s => (s.id === 'b2' ? shot('b2', 9737, 12537, 'gen-elsewhere') : s))
  now.overlays[1] = { ...card('card1', 25505, { lines: [{ text: 'Skin Care E-Commerce' }] }, true), graphic: { v: 1, edited: true, spec: { template: 'side_card', data: { lines: [{ text: 'Skin Care E-Commerce' }] }, look: { palette: { accent: '#ff0000' } } } } }
  const r = manualFromClip(el, made, now, opts)
  assert.equal(r.manual.music, undefined)
  assert.equal(r.manual.broll, undefined)
  assert.deepEqual(r.notKept.sort(), ['the new song', 'the clip in B-roll 2', 'the colours of the Side card'].sort())
})
