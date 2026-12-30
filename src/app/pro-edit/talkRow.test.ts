import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { inPlan, lengthOf, moveLine, oddLines, planOf, readPlan, samePlan, saysPlan, setIn, setShot, trim, type TalkRow, type TalkShot } from './talkRow'
import { ClashChoice, Lines } from './TalkCards'

const shot = (id: string, more: Partial<TalkShot> = {}): TalkShot => ({ id, kind: id[0] === 'g' ? 'graphic' : 'broll', what: `what ${id}`, ms: 2000, on: true, url: null, ...more })
const line = (id: string, words: string, more: object = {}) => ({ id, words: words.split(' ').map(t => ({ t, ms: 500 })), cut: [0, 0] as [number, number], in: true, shots: [] as TalkShot[], url: null, ...more })
// (c is out, with a graphic of its own; d begins with "So")
const ROW: TalkRow = { edit_id: 'e', kind: 'talk', length_ms: 12000, loose: [], lines: [line('a', 'అన్నం మనకు చాలా ఇష్టం'), line('b', 'मेरी माँ इसे घी से बनाती', { shots: [shot('g1'), shot('b1', { on: false })] }), line('c', 'Call ••• ••• now', { in: false, shots: [shot('g2', { on: false, gone: true })] }), line('d', 'So wash the rice', { leans: true }), line('e', 'Try it tonight')] }
const P = planOf(ROW), ids = (p: ReturnType<typeof planOf>) => inPlan(p).join(''), read = (p: unknown) => readPlan(p, ROW), no = (p: unknown, r: RegExp) => { const x = read(p); assert.equal(typeof x, 'string'); assert.match(x as string, r) }

test('the first and the last line move, and one that is out keeps its place', () => {
  assert.equal(ids(P), 'abde'); assert.equal(ids(moveLine(P, 'a', 1)), 'bade'); assert.equal(ids(moveLine(P, 'e', 0)), 'eabd'); assert.equal(ids(moveLine(P, 'a', 3)), 'bdea')
  for (const [id, to] of [['a', -1], ['e', 4], ['c', 0], ['a', 0]] as const) assert.equal(moveLine(P, id, to), P)
  assert.equal(ids(setIn(P, ROW, 'c', true)), 'abcde'); assert.equal(ids(setIn(setIn(P, ROW, 'b', false), ROW, 'b', true)), 'abde'); assert.ok(samePlan(setIn(setIn(P, ROW, 'b', false), ROW, 'b', true), P))
  assert.ok(samePlan(moveLine(moveLine(P, 'b', 2), 'b', 1), P)); assert.ok(!samePlan(moveLine(P, 'b', 2), P))
})
test('shorter word by word, never under two words, and back again; the length follows', () => {
  let p = P
  for (let i = 0; i < 9; i++) p = trim(p, ROW, 'a', 1, 1)
  assert.deepEqual(p.lines[0].cut, [0, 2]); assert.equal(lengthOf(ROW, p), 11000); assert.equal(trim(P, ROW, 'a', 0, -1), P)
  assert.ok(samePlan(trim(trim(p, ROW, 'a', 1, -1), ROW, 'a', 1, -1), P)); assert.equal(lengthOf(ROW, setIn(P, ROW, 'c', true)), 14000)
})
test('a line that begins with “so” after another line than before: said, not refused', () => {
  assert.deepEqual([oddLines(ROW, P), oddLines(ROW, moveLine(P, 'd', 0)), oddLines(ROW, setIn(P, ROW, 'b', false)), oddLines(ROW, trim(moveLine(P, 'd', 0), ROW, 'd', 0, 1))], [[], ['d'], ['d'], []]); assert.equal(typeof read(moveLine(P, 'd', 0)), 'object')
})
test('checked on the server: what cannot be is refused in words, and only what is known goes on', () => {
  assert.deepEqual(read({ lines: P.lines.map(l => ({ ...l, junk: 1 })), shots: [{ id: 'g1', on: false, junk: 1 }], junk: 1 }), { ...P, shots: [{ id: 'g1', on: false }] })
  no({ ...P, lines: P.lines.map(l => ({ ...l, in: false })) }, /One line has to stay/); no({ ...P, shots: [{ id: 'g2', on: true }] }, /graphic belongs to a line that is not in the video/); no({ lines: setIn(P, ROW, 'b', false).lines, shots: [{ id: 'b1', on: true }] }, /B-roll shot belongs to a line/)
  no({ ...P, lines: P.lines.map(l => l.id === 'a' ? { ...l, cut: [2, 1] } : l) }, /at least 2 words/)
  for (const bad of [null, 'x', [], {}, { lines: P.lines.slice(1) }, { lines: [...P.lines.slice(1), P.lines[1]] }, { lines: P.lines.map(l => l.id === 'a' ? { ...l, id: 'zz' } : l) }, { lines: P.lines.map(l => ({ ...l, in: 1 })) }, { lines: P.lines.map(l => ({ ...l, cut: [0] })) }, { lines: P.lines.map(l => ({ ...l, cut: ['0', 0] })) }, { ...P, shots: [{ id: 'zz', on: true }] }, { ...P, shots: [{ id: 'g1', on: 'no' }] }, { ...P, shots: [{ id: 'g1', on: false }, { id: 'g1', on: false }] }]) no(bad, /could not be read/)
})
test('what was changed, in a few words', () => {
  assert.equal(saysPlan(ROW, setIn(setIn(P, ROW, 'a', false), ROW, 'c', true)), '1 line out, 1 line back'); assert.equal(saysPlan(ROW, moveLine(P, 'e', 0)), 'another order')
  assert.equal(saysPlan(ROW, setShot(setShot(trim(P, ROW, 'a', 1, 1), ROW.lines[1].shots[0], false), ROW.lines[1].shots[1], true)), '1 line shorter, 1 graphic out, 1 B-roll shot back')
})
const html = (more: object = {}) => renderToStaticMarkup(createElement(Lines, { chatId: 'c', row: ROW, onSent: () => {}, ...more }))
test('on the screen: every line in words, the hidden ones as dots, nothing to send until something is changed', () => {
  const h = html()
  assert.match(h, /aria-label="Line 1 of 4: అన్నం మనకు చాలా ఇష్టం, 2\.0 s"/); assert.match(h, /మనకు/); assert.match(h, /घी से/); assert.match(h, /Call ••• ••• now/); assert.match(h, /its graphics and B-roll come back with it/); assert.ok(!h.includes('Make the video again'))
  assert.equal(h.match(/>Take out</g)?.length, 1, 'the graphic; the tools of a line come when it is tapped'); assert.equal(h.match(/>Bring back</g)?.length, 2)
  const w = html({ first: moveLine(setIn(P, ROW, 'a', false), 'd', 0) }); assert.match(w, /Make the video again/); assert.match(w, /starts with “So”/); assert.match(w, /1 line out, another order\. The video will be about 10 seconds long\./)
  const many = html({ row: { ...ROW, lines: Array.from({ length: 30 }, (_, i) => line(`l${i}`, 'two words')) } }); assert.match(many, /Show all 30 lines/)
})
test('the question when the chat and a hand edit meet has its answers as buttons', () => {
  const h = renderToStaticMarkup(createElement(ClashChoice, { chatId: 'c', editId: 'e', items: [{ part: 'line:a', name: 'this line' }, { part: 'music', name: 'the music' }], onSent: () => {} }))
  assert.match(h, /1\. This line/); assert.equal(h.match(/OK, keep it as it is/g)?.length, 2); assert.match(h, /disabled=""[^>]*>Send my answer/); assert.match(h, /Cancel, change nothing/)
})
