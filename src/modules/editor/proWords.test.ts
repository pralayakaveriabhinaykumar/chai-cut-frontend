// Words in a Pro edit (spec 008 stage 3): the captions are type graphics; a line is retyped keeping its timing
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { captionLines, retypePhrase, setLineText } from './proWords'

const phrase = (at: number, until: number, words: [string, number, boolean?][]) =>
  ({ at, until, style: 'chip', words: words.map(([text, a, hero]) => ({ text, at: a, hero: !!hero })) })
const typeOverlay = (id: string, start_ms: number, phrases: ReturnType<typeof phrase>[]) =>
  ({ id, start_ms, end_ms: start_ms + 7000, graphic: { v: 1, edited: false, spec: { template: 'type', data: { layer: 'front', phrases } } } })

test('the caption lines of a Pro edit, in time order, at clip time', () => {
  const ovs = [
    typeOverlay('b', 7000, [phrase(100, 900, [['through', 100], ['self', 400], ['learning', 600, true]])]),
    typeOverlay('a', 0, [phrase(150, 950, [['hi', 150], ['my', 590], ['name', 690], ['is', 830]]), phrase(1000, 1800, [['narasimha', 1000]])]),
    { id: 'card', start_ms: 3000, end_ms: 5000, graphic: { v: 1, spec: { template: 'sticker', data: { text: 'TEAM LEADER' } } } },
    { id: 'behind', start_ms: 0, end_ms: 2000, graphic: { v: 1, spec: { template: 'type', data: { layer: 'behind', phrases: [phrase(0, 900, [['BIG', 0]])] } } } },
  ]
  const lines = captionLines(ovs)
  assert.deepEqual(lines.map(l => [l.overlayId, l.phrase, l.startMs, l.text]), [
    ['a', 0, 150, 'hi my name is'], ['a', 1, 1000, 'narasimha'], ['b', 0, 7100, 'through self learning'],
  ])
  assert.equal(lines[2].endMs, 7900)
})

test('a fixed word keeps every timing', () => {
  const p = phrase(150, 950, [['at', 150], ['pratija', 400, true], ['college', 700]])
  const q = retypePhrase(p, 'at Pragati college')
  assert.deepEqual(q.words.map(w => [w.text, w.at, w.hero]), [['at', 150, false], ['Pragati', 400, true], ['college', 700, false]])
  assert.equal(q.until, 950)
})

test('more words than before: the extra ones share the last word\'s time; fewer: the rest dropped', () => {
  const p = phrase(0, 900, [['nextjs', 0], ['react', 500]])
  assert.deepEqual(retypePhrase(p, 'Next.js and React').words.map(w => [w.text, w.at]), [['Next.js', 0], ['and', 500], ['React', 500]])
  assert.deepEqual(retypePhrase(p, 'React').words.map(w => [w.text, w.at]), [['React', 0]])
})

test('an empty line keeps one empty slot (the line is cleared, not broken)', () => {
  const q = retypePhrase(phrase(0, 900, [['um', 0], ['so', 300]]), '   ')
  assert.deepEqual(q.words.map(w => w.text), [''])
})

test('Telugu and Tenglish words go in as typed', () => {
  const q = retypePhrase(phrase(0, 900, [['ఈరోజు', 0], ['మనం', 400]]), 'ఈరోజు మనం')
  assert.deepEqual(q.words.map(w => w.text), ['ఈరోజు', 'మనం'])
})

test('setting a line marks the graphic edited and changes nothing else', () => {
  const ov = typeOverlay('a', 0, [phrase(150, 950, [['hi', 150], ['my', 590]]), phrase(1000, 1800, [['narasimha', 1000]])])
  const g = setLineText(ov.graphic, 1, 'Narasimha')
  assert.equal(g.edited, true)
  assert.equal(g.spec.data.phrases[1].words[0].text, 'Narasimha')
  assert.equal(g.spec.data.phrases[0].words[0].text, 'hi')
  assert.equal(ov.graphic.spec.data.phrases[1].words[0].text, 'narasimha')   // (the original untouched)
})

test('a hidden caption graphic has no lines; a trimmed one only the lines still in it, at their real time', () => {
  const hidden = { ...typeOverlay('h', 0, [phrase(100, 900, [['gone', 100]])]), hidden: true }
  // (its first 1 s trimmed off on the timeline: starts at 5000, plays the graphic from its 1000 ms)
  const trimmed = { ...typeOverlay('t', 5000, [phrase(100, 900, [['cut', 100]]), phrase(1200, 2000, [['kept', 1200]]), phrase(8000, 8800, [['after', 8000]])]),
    source_offset_ms: 1000, end_ms: 5000 + 6000 }
  const lines = captionLines([hidden, trimmed])
  assert.deepEqual(lines.map(l => [l.overlayId, l.phrase, l.startMs, l.endMs, l.text]), [['t', 1, 5200, 6000, 'kept']])
})

test('the line under the playhead (between lines: none)', async () => {
  const { lineAt } = await import('./proWords')
  const lines = captionLines([typeOverlay('a', 0, [phrase(150, 950, [['hi', 150]]), phrase(1000, 1800, [['there', 1000]])])])
  assert.equal(lineAt(lines, 500)?.phrase, 0)
  assert.equal(lineAt(lines, 1000)?.phrase, 1)
  assert.equal(lineAt(lines, 975), null)
  assert.equal(lineAt(lines, 1800), null)
})

test('a caption graphic is told from the other graphics (a big word behind the head is not a caption)', async () => {
  const { isCaptionGraphic } = await import('./proWords')
  assert.equal(isCaptionGraphic(typeOverlay('a', 0, []).graphic), true)
  assert.equal(isCaptionGraphic({ spec: { template: 'type', data: { layer: 'behind' } } }), false)
  assert.equal(isCaptionGraphic({ spec: { template: 'sticker', data: {} } }), false)
  assert.equal(isCaptionGraphic(null), false)
})

test('a graphic marked behind the speaker on the layer itself is not a caption either', async () => {
  const { isCaptionGraphic } = await import('./proWords')
  assert.equal(isCaptionGraphic({ behind: true, spec: { template: 'type', data: { layer: 'front' } } }), false)
})

test('going to a line stops in its middle — not later than just after its last word comes in', () => {
  const [a, b, c] = captionLines([typeOverlay('a', 1000, [
    phrase(150, 950, [['hi', 150], ['my', 590], ['name', 690], ['is', 830]]),   // (whole-line style: shown from its start)
    phrase(1000, 4000, [['slow', 1000], ['reveal', 1300]]),                    // (a long line: its words are all in early)
    phrase(4100, 4150, [['blink', 4100]]),                                     // (a very short line)
  ])])
  assert.equal(a.fullMs, 1000 + 550)               // (the middle of 150–950, so the next line isn't coming in yet)
  assert.equal(b.fullMs, 1000 + 1300 + 200)        // (just after its last word, before the middle)
  assert.ok(c.fullMs >= c.startMs && c.fullMs < c.endMs)
})
