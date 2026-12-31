import test from 'node:test'
import assert from 'node:assert/strict'
import { EMPTY, add, current, drop, failed, failedSays, finished, move, next, putIn, retryAll, timeLeft, whole, type Queue } from './uploadQueue'

type F = { name: string; size: number }
const files = (n: number, from = 0): F[] => Array.from({ length: n }, (_, i) => ({ name: `IMG_${from + i}.MOV`, size: 100 }))
/** The uploader played: `bad` says how often a clip fails, `no` is refused for good. → what was attached, in order */
function play(q: Queue<F>, bad: Record<number, number> = {}, no: number[] = []) {
  let ids: string[] = []; const place = new Map<string, number>(), order: number[] = []
  for (let k = 0; k < 1000; k++) {
    if (!current(q)) { const x = next(q); q = x.q; if (!x.item) return { q, ids, order }; order.push(x.item.n) }
    const n = current(q)!.n
    if (no.includes(n)) { q = failed(q, 'Your plan is full.', false).q; continue }
    if (bad[n]) { bad[n]--; q = failed(q, 'broken', true).q; continue }
    const f = finished(q); q = f.q; place.set(`v${n}`, n); ids = putIn(ids, place, `v${n}`, n)
  }
  throw new Error('it never ends')
}
const ids = (n: number) => Array.from({ length: n }, (_, i) => `v${i}`)

test('sixty go up one after another, in the order they were picked', () => {
  const r = play(add(EMPTY as Queue<F>, files(60)))
  assert.deepEqual([r.ids, r.q.items.length, whole(r.q).done], [ids(60), 0, 60])
})
test('one that breaks off goes on by itself; one that keeps failing stands aside, has a turn at the end, and comes back to its own place', () => {
  const r = play(add(EMPTY as Queue<F>, files(60)), { 3: 1, 10: 3 })
  assert.deepEqual(r.ids, ids(60))
  assert.deepEqual([r.order.filter(n => n === 3).length, r.order.at(-1)], [1, 10])
})
test('what cannot go up stops nobody, is named with its reason, and one tap tries it again', () => {
  const r = play(add(EMPTY as Queue<F>, files(60)), { 5: 99 }, [58, 59])
  assert.equal(r.ids.length, 57)
  assert.deepEqual(failedSays(r.q), ['1 clip did not upload (IMG_5.MOV). The connection broke off.', '2 clips did not upload (IMG_58.MOV, IMG_59.MOV). Your plan is full.'])
  assert.deepEqual([whole(r.q).failed, whole(r.q).busy], [3, false])
  assert.equal(play(retryAll(r.q)).q.items.length, 0)
  assert.equal(drop(r.q, i => i.state === 'failed').items.length, 0)
})
test('more picked while some go up; the count is of all of them, and begins anew when all is done', () => {
  let q = next(add(EMPTY as Queue<F>, files(3))).q
  q = add(q, files(2, 3))
  assert.deepEqual(whole(q, 50, 10), { all: 5, at: 1, done: 0, failed: 0, busy: true, percent: 10, secondsLeft: 45 })
  q = finished(q).q; assert.deepEqual([whole(q).at, whole(q).percent], [2, 20])
  const r = play(q); assert.deepEqual(whole(add(r.q, files(1))).all, 1)
})
test('nothing going up: nothing breaks', () => {
  assert.deepEqual([finished(EMPTY as Queue<F>).n, failed(EMPTY as Queue<F>, 'x', true).goOn, next(EMPTY as Queue<F>).item], [null, false, null])
})
test('moved: up, down, straight to a place, and never out of the list', () => {
  assert.deepEqual([move([1, 2, 3], 2, 0), move([1, 2, 3], 0, 9), move([1, 2, 3], 0, -4), move([1, 2, 3], 1, NaN), move([1, 2, 3], 7, 0)], [[3, 1, 2], [2, 3, 1], [1, 2, 3], [1, 2, 3], [1, 2, 3]])
  assert.deepEqual([timeLeft(null), timeLeft(20), timeLeft(125), timeLeft(4000)], ['', 'under a minute left', 'about 3 min left', 'about 1 h 7 min left'])
})
