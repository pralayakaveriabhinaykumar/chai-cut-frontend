// B-roll in Simple Pro mode (spec 008 stage 5): the Pro edit's B-roll shots as a creator sees them
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { brollAt, brollItems, partsAfterSwap, swapLength } from './proBroll'

const shot = (id: string, start_ms: number, end_ms: number, video: string, extra: Record<string, unknown> = {}) =>
  ({ id, start_ms, end_ms, layout: 'vertical', crop_boxes: [{ id: `b-${id}`, source_video_id: video, source_offset_ms: 0, ...extra }] })

test('B-roll shots in time order; a graphic part is not B-roll', () => {
  const items = brollItems([
    shot('c', 9737, 12537, 'gen1'),
    shot('a', 2600, 6010, 'gen0'),
    shot('g', 14793, 17100, 'scene', { graphic: { v: 1, spec: { template: 'logos' } } }),
  ])
  assert.deepEqual(items.map(i => [i.n, i.ids, i.start_ms, i.end_ms, i.videoId]), [[1, ['a'], 2600, 6010, 'gen0'], [2, ['c'], 9737, 12537, 'gen1']])
})

test('one clip cut into touching parts is one B-roll (all its parts move together)', () => {
  const items = brollItems([
    shot('p1', 50673, 51433, 'gen4'), shot('p2', 51433, 52600, 'gen4'), shot('p3', 52600, 53433, 'gen4'), shot('p4', 53433, 54533, 'gen4'),
    shot('q', 54533, 56000, 'other'),                 // (touching, but another clip)
    shot('r1', 92295, 93900, 'gen8'), shot('r2', 94000, 95515, 'gen8'),   // (same clip with a gap: two B-rolls)
  ])
  assert.deepEqual(items.map(i => [i.ids.join('+'), i.start_ms, i.end_ms]), [
    ['p1+p2+p3+p4', 50673, 54533], ['q', 54533, 56000], ['r1', 92295, 93900], ['r2', 94000, 95515],
  ])
  assert.deepEqual(items.map(i => i.n), [1, 2, 3, 4])
})

test('the B-roll showing at a time (a click on the video picks it)', () => {
  const items = brollItems([shot('a', 2600, 6010, 'gen0'), shot('c', 9737, 12537, 'gen1')])
  assert.equal(brollAt(items, 3000)?.ids[0], 'a')
  assert.equal(brollAt(items, 6010), null)
  assert.equal(brollAt(items, 9737)?.ids[0], 'c')
  assert.equal(brollAt(items, 100), null)
})

test('a new clip fills the B-roll from its start; a shorter clip ends the B-roll early (the speaker comes back), never longer', () => {
  assert.equal(swapLength(3400, 12000), 3400)
  assert.equal(swapLength(3400, 2000), 2000)
  assert.equal(swapLength(3400, null), 3400)       // (length unknown: as it was)
  assert.equal(swapLength(3400, 0), 3400)
})

test('a swapped clip plays on through the parts; parts past its end go', () => {
  const item = brollItems([shot('p1', 50000, 51000, 'old'), shot('p2', 51000, 52500, 'old'), shot('p3', 52500, 54000, 'old')])[0]
  assert.deepEqual(partsAfterSwap(item, 4000), [{ id: 'p1', offset_ms: 0, end_ms: 51000 }, { id: 'p2', offset_ms: 1000, end_ms: 52500 }, { id: 'p3', offset_ms: 2500, end_ms: 54000 }])
  // (a 2 s clip: the first part whole, the second cut at 52 s, the third gone)
  assert.deepEqual(partsAfterSwap(item, 2000), [{ id: 'p1', offset_ms: 0, end_ms: 51000 }, { id: 'p2', offset_ms: 1000, end_ms: 52000 }, { id: 'p3', offset_ms: 2500, end_ms: null }])
})
