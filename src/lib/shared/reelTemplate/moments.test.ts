import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pickMoments } from './moments'
import type { Piece, SourceVideo, Moment } from './types'

const FPS = 30
/** pieces back to back on the clip's timeline, lengths in ms, speed 1 unless given */
function pieces(lengths: number[], speeds: number[] = []): Piece[] {
  let t = 0
  return lengths.map((ms, i) => {
    const p: Piece = {
      slot: i, start_frame: Math.round(t * FPS / 1000), end_frame: Math.round((t + ms) * FPS / 1000),
      start_ms: t, end_ms: t + ms, speed: speeds[i] ?? 1, transition_in: { type: 'cut', ms: 0 },
    }
    t += ms
    return p
  })
}
function video(id: string, duration_ms: number, more: Partial<SourceVideo> = {}): SourceVideo {
  return { id, duration_ms, width: 1080, height: 1920, words: [], cuts: [], faces: [], good: [], ...more }
}
/** the stretch of footage a moment takes */
function used(p: Piece, m: Moment) { return { id: m.video_id, a: m.source_ms, b: m.source_ms + (p.end_ms - p.start_ms) * p.speed } }
function noFootageTwice(ps: Piece[], ms: Moment[]) {
  const u = ms.map((m, i) => used(ps[i], m))
  for (let i = 0; i < u.length; i++)
    for (let j = i + 1; j < u.length; j++)
      assert.ok(u[i].id !== u[j].id || u[i].b <= u[j].a || u[j].b <= u[i].a, `moments ${i} and ${j} share footage: ${JSON.stringify([u[i], u[j]])}`)
}
function insideVideos(ps: Piece[], ms: Moment[], vs: SourceVideo[]) {
  ms.forEach((m, i) => {
    const v = vs.find(x => x.id === m.video_id)!
    const u = used(ps[i], m)
    assert.ok(v && u.a >= 0 && u.b <= v.duration_ms, `moment ${i} runs outside its video: ${JSON.stringify(u)}`)
  })
}

test('a video with nothing known gives one moment per piece, spread over the whole video, in order', () => {
  const ps = pieces([2000, 2000, 2000, 2000, 2000])
  const vs = [video('a', 100_000)]
  const ms = pickMoments(ps, vs)
  assert.equal(ms.length, 5)
  noFootageTwice(ps, ms); insideVideos(ps, ms, vs)
  const starts = ms.map(m => m.source_ms)
  assert.deepEqual([...starts].sort((x, y) => x - y), starts, 'in the order of the video')
  assert.ok(starts[0] < 20_000 && starts[4] > 75_000, `spread over the video: ${starts}`)
  const gaps = starts.slice(1).map((s, i) => s - starts[i])
  assert.ok(Math.max(...gaps) < 2 * Math.min(...gaps), `evenly: ${gaps}`)
})

test('the same input gives the same moments', () => {
  const ps = pieces([1500, 900, 2400])
  const vs = [video('a', 30_000, { cuts: [4000, 11_000], good: [{ start_ms: 20_000, end_ms: 23_000, score: 80 }] }), video('b', 8000)]
  assert.deepEqual(pickMoments(ps, vs), pickMoments(ps, vs))
})

test('a moment never runs across a cut in the video', () => {
  const cuts = Array.from({ length: 19 }, (_, i) => (i + 1) * 2500)       // shots of 2.5 s
  const ps = pieces([2000, 2000, 2000, 2000, 2000, 2000, 2000, 2000])
  const vs = [video('a', 50_000, { cuts })]
  const ms = pickMoments(ps, vs)
  assert.equal(ms.length, 8)
  noFootageTwice(ps, ms); insideVideos(ps, ms, vs)
  ms.forEach((m, i) => {
    const u = used(ps[i], m)
    for (const c of cuts) assert.ok(c <= u.a || c >= u.b, `moment ${i} ${JSON.stringify(u)} runs across the cut at ${c}`)
  })
})

/** how many of the cuts a moment runs across */
const crossed = (p: Piece, m: Moment, cuts: number[]) => cuts.filter(c => c > m.source_ms && c < used(p, m).b).length

test('a piece longer than every shot between cuts still gets footage, across as few cuts as it can, and the rest go on', () => {
  const cuts = [3000, 6000, 9000]
  const ps = pieces([2000, 4000, 1000])
  const vs = [video('a', 12_000, { cuts })]
  const ms = pickMoments(ps, vs)
  assert.equal(ms.length, 3)
  noFootageTwice(ps, ms); insideVideos(ps, ms, vs)
  assert.equal(crossed(ps[1], ms[1], cuts), 1)
  assert.equal(crossed(ps[0], ms[0], cuts) + crossed(ps[2], ms[2], cuts), 0, 'pieces that fit a shot still never cross a cut')
})

test("r12's four long pieces on a video cut every 2 seconds: all filled, each across the fewest cuts possible", () => {
  const ps = pieces([2400, 760, 6160, 1160])                             // r12's slots
  const cuts = Array.from({ length: 29 }, (_, i) => (i + 1) * 2000)
  const vs = [video('a', 60_000, { cuts })]
  const ms = pickMoments(ps, vs)
  assert.equal(ms.length, 4)
  noFootageTwice(ps, ms); insideVideos(ps, ms, vs)
  assert.deepEqual(ms.map((m, i) => crossed(ps[i], m, cuts)), [1, 0, 3, 0])
})

test('a slowed or sped-up piece takes its length times its speed of footage, and stays inside the video', () => {
  const ps = pieces([2000, 2000], [2, 0.5])                                // 4 s and 1 s of footage
  const vs = [video('a', 5000)]
  const ms = pickMoments(ps, vs)
  assert.equal(ms.length, 2)
  noFootageTwice(ps, ms); insideVideos(ps, ms, vs)
})

test('too little footage gives fewer moments, the first pieces first', () => {
  const ps = pieces([3000, 3000, 3000, 3000])
  const vs = [video('a', 7000)]
  const ms = pickMoments(ps, vs)
  assert.equal(ms.length, 2)
  noFootageTwice(ps, ms); insideVideos(ps, ms, vs)
})

test('footage that only just fits is all used', () => {
  const ps = pieces([2000, 3000, 1000, 4000])
  const vs = [video('a', 10_000)]
  const ms = pickMoments(ps, vs)
  assert.equal(ms.length, 4)
  noFootageTwice(ps, ms); insideVideos(ps, ms, vs)
})

test('no videos, an empty video or no pieces give no moments', () => {
  assert.deepEqual(pickMoments(pieces([1000]), []), [])
  assert.deepEqual(pickMoments(pieces([1000]), [video('a', 0)]), [])
  assert.deepEqual(pickMoments([], [video('a', 10_000)]), [])
})

test('the parts judged good are used first, the best one for the first piece', () => {
  const good = [{ start_ms: 70_000, end_ms: 74_000, score: 60 }, { start_ms: 12_000, end_ms: 15_000, score: 95 }]
  const ps = pieces([2500, 2500, 2500])
  const vs = [video('a', 100_000, { good })]
  const ms = pickMoments(ps, vs)
  assert.equal(ms.length, 3)
  noFootageTwice(ps, ms); insideVideos(ps, ms, vs)
  const inside = (m: Moment, p: Piece, g: { start_ms: number; end_ms: number }) => m.source_ms >= g.start_ms && used(p, m).b <= g.end_ms
  assert.ok(inside(ms[0], ps[0], good[1]), `first piece in the best part: ${ms[0].source_ms}`)
  assert.ok(inside(ms[1], ps[1], good[0]) || inside(ms[2], ps[2], good[0]), `the other good part is used too: ${JSON.stringify(ms)}`)
})

test('moments where the face is seen win over moments where it is not, when that is known', () => {
  const faces = [40_000, 40_500, 41_000, 41_500, 42_000, 42_500].map(t_ms => ({ t_ms, x: 0.4, y: 0.3, w: 0.2, h: 0.2 }))
  const ps = pieces([2000])
  const ms = pickMoments(ps, [video('a', 100_000, { faces })])
  assert.ok(ms[0].source_ms >= 40_000 && ms[0].source_ms + 2000 <= 42_600, `${ms[0].source_ms}`)
})

test('several videos share the pieces, each used over its whole length', () => {
  const ps = pieces(Array(8).fill(2000))
  const vs = [video('a', 40_000), video('b', 40_000)]
  const ms = pickMoments(ps, vs)
  assert.equal(ms.length, 8)
  noFootageTwice(ps, ms); insideVideos(ps, ms, vs)
  for (const id of ['a', 'b']) {
    const mine = ms.filter(m => m.video_id === id)
    assert.ok(mine.length >= 3, `video ${id} gets its share: ${mine.length}`)
    const s = mine.map(m => m.source_ms)
    assert.ok(Math.min(...s) < 10_000 && Math.max(...s) > 28_000, `video ${id} used over its length: ${s}`)
  }
})

test('a short video and a long one: the pieces go where the footage is', () => {
  const ps = pieces(Array(6).fill(2000))
  const vs = [video('short', 3000), video('long', 60_000)]
  const ms = pickMoments(ps, vs)
  assert.equal(ms.length, 6)
  noFootageTwice(ps, ms); insideVideos(ps, ms, vs)
  assert.ok(ms.filter(m => m.video_id === 'short').length <= 1)
})

test('a long video with many pieces and many cuts is quick', () => {
  const cuts = Array.from({ length: 1500 }, (_, i) => (i + 1) * 2400 + (i % 7) * 100)
  const good = Array.from({ length: 200 }, (_, i) => ({ start_ms: i * 18_000, end_ms: i * 18_000 + 6000, score: (i * 37) % 100 }))
  const ps = pieces(Array(60).fill(1200))
  const t0 = Date.now()
  const vs = [video('a', 3_600_000, { cuts, good })]
  const ms = pickMoments(ps, vs)
  assert.equal(ms.length, 60)
  noFootageTwice(ps, ms); insideVideos(ps, ms, vs)
  assert.ok(Date.now() - t0 < 2000, `${Date.now() - t0} ms`)
})

test('a moment starts where a word starts, not in the middle of one, when the words are known', () => {
  const words = Array.from({ length: 200 }, (_, i) => ({ start_ms: i * 450 + 37, end_ms: i * 450 + 400, text: 'w' }))
  const ps = pieces([2000, 2000, 2000])
  const ms = pickMoments(ps, [video('a', 90_000, { words })])
  assert.equal(ms.length, 3)
  for (const m of ms) assert.ok(words.some(w => w.start_ms === m.source_ms), `${m.source_ms}`)
})

// ── talking videos (user's answer A): one unbroken stretch of one video ──
import { pickTalking } from './moments'

/** words every 400 ms, with a 1.2 s pause before the given sentence starts */
function speech(sentences: number[], end: number) {
  const words: { start_ms: number; end_ms: number; text: string }[] = []
  for (let t = 0; t < end; t += 400) {
    if (sentences.some(s => t < s && t + 400 > s - 1200)) continue          // the pause before each sentence
    words.push({ start_ms: t, end_ms: t + 330, text: 'w' })
  }
  for (const s of sentences) words.push({ start_ms: s, end_ms: s + 330, text: 'So' })
  return words.sort((a, b) => a.start_ms - b.start_ms)
}
function oneStretch(ps: Piece[], ms: Moment[]) {
  assert.ok(ms.every(m => m.video_id === ms[0].video_id), 'one video')
  ms.forEach((m, i) => assert.equal(m.source_ms - ms[0].source_ms, ps[i].start_ms - ps[0].start_ms, `piece ${i} runs on from the one before`))
}

test('talking: every piece runs on from the one before in one video, at normal speed whatever the slot\'s speed', () => {
  const ps = pieces([1200, 800, 2500, 1500], [2, 1, 0.5, 1])
  const ms = pickTalking(ps, [video('a', 30_000)])
  assert.equal(ms.length, 4)
  oneStretch(ps, ms)
})

test('talking with nothing known: the start of the longest video', () => {
  const ps = pieces([2000, 2000])
  assert.deepEqual(pickTalking(ps, [video('a', 10_000), video('b', 50_000)]), [{ video_id: 'b', source_ms: 0 }, { video_id: 'b', source_ms: 2000 }])
})

test('talking with words: it starts where a sentence starts after a pause, and ends in a pause', () => {
  const ps = pieces([3000, 3000])                                          // 6 s
  const words = speech([10_000, 16_100, 30_000], 40_000)
  const ms = pickTalking(ps, [video('a', 40_000, { words })])
  assert.equal(ms.length, 2)
  oneStretch(ps, ms)
  assert.equal(ms[0].source_ms, 10_000, 'the sentence at 10 s, whose 6 s end in the pause before 16.1 s')
})

test('talking: a part judged good wins, and where the face is seen, when known', () => {
  const ps = pieces([2000, 2000])
  const good = [{ start_ms: 25_000, end_ms: 30_000, score: 90 }]
  const ms = pickTalking(ps, [video('a', 60_000, { good })])
  assert.ok(ms[0].source_ms >= 25_000 && ms[0].source_ms + 4000 <= 30_000, `${ms[0].source_ms}`)
  const faces = [41_000, 42_000, 43_000, 44_000, 45_000, 46_000].map(t_ms => ({ t_ms, x: 0.4, y: 0.3, w: 0.2, h: 0.2 }))
  const mf = pickTalking(ps, [video('a', 60_000, { faces })])
  assert.ok(mf[0].source_ms >= 41_000 && mf[0].source_ms + 4000 <= 46_000, `${mf[0].source_ms}`)
})

test('talking: the stretch with the fewest cuts of the video inside it', () => {
  const ps = pieces([3000, 3000])
  const cuts = [2000, 4000, 6000, 8000, 20_000, 40_000]                    // a clean stretch from 8 s to 20 s
  const ms = pickTalking(ps, [video('a', 45_000, { cuts })])
  const s = ms[0].source_ms
  assert.equal(cuts.filter(c => c > s && c < s + 6000).length, 0, `${s}`)
})

test('talking on a video shorter than the template: only the pieces that fit whole', () => {
  const ps = pieces([3000, 3000, 3000, 3000])
  const ms = pickTalking(ps, [video('a', 10_000)])
  assert.equal(ms.length, 3)
  oneStretch(ps, ms)
  assert.ok(ms[2].source_ms + 3000 <= 10_000)
  assert.deepEqual(pickTalking(ps, [video('a', 2000)]), [])
})

test('talking: no pieces or no videos give no moments, and the same input the same moments', () => {
  assert.deepEqual(pickTalking([], [video('a', 9000)]), [])
  assert.deepEqual(pickTalking(pieces([1000]), []), [])
  const ps = pieces([2000, 1000])
  const vs = [video('a', 40_000, { words: speech([5000, 21_000], 40_000), cuts: [12_000], good: [{ start_ms: 20_000, end_ms: 26_000, score: 70 }] })]
  assert.deepEqual(pickTalking(ps, vs), pickTalking(ps, vs))
})

test("long montage pieces: the long clean stretches are kept for the long pieces still to come (r7's slots, 3 clips cut every 4.1 s)", () => {
  const ps = pieces([5000, 9320, 11320, 3440, 11520, 4880, 2480, 3600])      // r7's slots: 51.6 s
  const vs = [20_000, 15_000, 10_000].map((d, i) => video(`c${i + 1}`, d, { cuts: Array.from({ length: Math.floor(d / 4100) }, (_, k) => (k + 1) * 4100) }))
  const ms = pickMoments(ps, vs)
  // 45 s of footage: the first five fit whole when packed (c1: 5 + 11.5, c2: 11.3 + 3.4, c3: 9.3); the 4.9 s sixth cannot
  assert.equal(ms.length, 5, JSON.stringify(ms))
  noFootageTwice(ps, ms); insideVideos(ps, ms, vs)
  assert.deepEqual(pickMoments(ps, vs), ms)
})

test('a long piece is dropped only when no unused stretch of footage is long enough for it, cuts or not', () => {
  const ps = pieces([3000, 3000, 8000])
  const vs = [video('a', 10_000, { cuts: [2500, 5000, 7500] })]
  const ms = pickMoments(ps, vs)
  assert.equal(ms.length, 2, 'after 6 s are used, no 8 s stretch is left')
  const vs2 = [video('a', 14_000, { cuts: [2500, 5000, 7500, 10_000] })]
  const ms2 = pickMoments(ps, vs2)
  assert.equal(ms2.length, 3, 'with 14 s the two short ones leave 8 s in one piece')
  noFootageTwice(ps, ms2); insideVideos(ps, ms2, vs2)
})
