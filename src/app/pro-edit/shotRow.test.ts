import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bring, landing, lengthOf, move, nextFree, repair, rowOf, same, swap, takeOut, wrongIn, type Shot } from './shotRow'

// The row of shot cards changed by hand: npx tsx --test src/app/pro-edit/shotRow.test.ts
const shot = (window: string, start_ms = 0, end_ms = 0, fills_ms = 9000): Shot => ({ window, what: window, start_ms, end_ms, fills_ms, url: null })
const cards = [shot('a', 0, 1000), shot('b', 1000, 3000), shot('c', 3000, 3600), shot('d', 3600, 5000)], made = rowOf(cards), windows = (r: { window: string }[]) => r.map(p => p.window).join(''), places = (r: { place: number | null }[]) => r.map(p => p.place)

test('a card moved takes the place it lands in; the places keep their order and length', () => {
  const r = move(made, 0, 2)
  assert.deepEqual([windows(r), places(r), lengthOf(r[2], cards)], ['bcad', [0, 1, 2, 3], 600])
  assert.deepEqual([windows(move(r, 2, 0)), same(move(r, 2, 0), made), same(r, made)], ['abcd', true, false])
  assert.equal(move(made, 0, 9), made, 'no such place')
})
test('one taken out takes its place with it, and comes back into it; when that is gone, or it was never in, it gets a new one', () => {
  const r = takeOut(made, 1); assert.deepEqual([windows(r), places(r)], ['acd', [0, 2, 3]])
  const b = bring(r, 'b', 2, cards); assert.deepEqual([b.at, same(b.row, made)], [1, true])
  const last = bring(takeOut(made, 3), 'd', 0, cards); assert.ok(same(last.row, made))
  const x = bring(made, 'x', 1, cards); assert.deepEqual([windows(x.row), places(x.row), x.at, lengthOf(x.row[2], cards)], ['abxcd', [0, 1, null, 2, 3], 2, null])
  const s = swap(made, 1, 'x'), again = bring(s, 'b', 3, cards); assert.deepEqual([windows(again.row), places(again.row)], ['axcdb', [0, 1, 2, 3, null]], 'x stands in its place')
})
test('a short shot in a long place: which one and how much is said, and one tap puts it right with the least change', () => {
  const wink = shot('wink', 0, 0, 1200), all = (w: string) => [...cards, wink].find(c => c.window === w), r = swap(made, 1, 'wink')
  assert.equal(wrongIn(made, cards, all), null)
  assert.equal(wrongIn(takeOut(takeOut(made, 0), 0), cards, all)!.text, 'A reel needs at least 3 shots.')
  assert.deepEqual(wrongIn(r, cards, all), { at: 1, short: true, text: '“wink” is too short for place 2: it can fill 1.2 s and the place is 2.0 s.' })
  const f = repair(r, cards, all)!; assert.deepEqual([windows(f.row), f.says, wrongIn(f.row, cards, all)], ['wink' + 'acd', 'Exchange it with shot 1, “a”', null])
  // nobody in the row can take that place: one that is not in it yet
  const short = cards.map(c => ({ ...c, fills_ms: 1500 })), tight = (w: string) => [...short, wink, shot('x')].find(c => c.window === w); assert.equal(repair(r, short, tight), null)
  assert.deepEqual([windows(repair(r, short, tight, [shot('x')])!.row), repair(r, short, tight, [shot('x')])!.says], ['axcd', 'Put “x” there instead'])
  assert.equal(wrongIn([...made, { window: 'wink', place: null }], cards, all), null, 'a new place is made to fit it')
})
test('what may not move keeps its place, and the others go round it; steps come back where their number says', () => {
  const you = { ...shot('b'), locks: { move: 'no' } }, all = (w: string) => [cards[0], you, cards[2], cards[3]].find(c => c.window === w)
  assert.deepEqual([windows(move(made, 0, 2, all)), windows(move(made, 0, 3, all)), move(made, 1, 2, all)], ['cbad', 'cbda', made])
  assert.deepEqual([landing(made, 0, 1, all), landing(made, 0, 2, all), landing(made, 2, 1, all)], [0, 2, 2])
  const steps = ['s0', 's2'].map((w, i) => ({ ...shot(w), rank: i * 2 })), late = { ...shot('s1'), rank: 1 }, b = bring(rowOf(steps), 's1', 1, steps, w => [...steps, late].find(c => c.window === w)); assert.deepEqual([windows(b.row), b.at], ['s0s1s2', 1])
})
test('the buttons go to the next card that may move; steps brought back in any order stand in theirs; nothing made is shown before what it needs', () => {
  const you = { ...shot('b'), locks: { move: 'no' } }, all = (w: string) => [cards[0], you, cards[2], { ...cards[3], locks: { move: 'no' } }].find(c => c.window === w)
  assert.deepEqual([nextFree(made, 0, 1, all), nextFree(made, 2, -1, all), nextFree(made, 2, 1, all)], [2, 0, -1])
  const steps = ['s0', 's1', 's2', 's4'].map((w, i) => ({ ...shot(w), rank: [0, 1, 2, 4][i] })), late = { ...shot('s3'), rank: 3 }, find = (w: string) => [...steps, late].find(c => c.window === w); let r = takeOut(rowOf(steps), 2); r = bring(r, 's3', 0, steps, find).row; r = bring(r, 's2', 0, steps, find).row
  assert.deepEqual([windows(r), places(r)], ['s0s1s2s3s4', [0, 1, 2, null, 3]])
  const dish = [['a', 9000, 1000], ['b', 9000, 5000], ['c', 9000, 9000]].map(([w, fills, at], i) => ({ ...shot(w as string, i * 1000, i * 1000 + (i === 1 ? 2000 : 1000), fills as number), done: ['v', at] as [string, number] })), look = (w: string) => [...dish, { ...shot('z', 0, 0, 1200), done: ['v', 7000] as [string, number] }].find(c => c.window === w), mixed = move(rowOf(dish), 2, 0)
  assert.match(wrongIn(mixed, dish, look)!.text, /“c” is done after “a”: the order of making it is kept/); assert.equal(wrongIn(rowOf(dish), dish, look), null); assert.equal(repair(swap(rowOf(dish), 1, 'z'), dish, look), null, 'no repair that is refused after')
})
