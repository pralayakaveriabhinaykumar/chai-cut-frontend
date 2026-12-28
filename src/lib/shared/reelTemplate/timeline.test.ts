import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { cleanTemplate, type ReelTemplate, type TemplateSlot } from './template'
import { planTimeline, sourceMs } from './timeline'
import type { Piece } from './types'

/**
 * How the export counts a part's frames (worker render.py, trim_slot), measured with ffmpeg on a 30 fps video on
 * 28 Dec 2026 (72 lengths x starts x speeds 1, 0.5 and 2): a part at another speed keeps the frames that start before
 * its length in ms (trim=duration); a plain part the source frames from its start up to start + length. So a length
 * in ms that rounds UP past n frames gives n + 1 (Stage 0, clip B: frames 285-335 saved as 1667 ms came out 51 frames,
 * and every later cut a frame late); any length from (n - 1) frames to n frames, never over, gives exactly n.
 */
const exportFrames = (lengthMs: number, fps: number) => Math.ceil(lengthMs * fps / 1000 - 1e-9)

/**
 * How long the export makes a transition, in frames (render.py _transition_joins, step for step): never longer than
 * either part's length in ms, whole frames each side; one that comes out longer is cut down by 2 frames at a time.
 * r13 on QA (28 Dec): a 333 ms transition after a 10-frame part saved as 333 ms is 10 frames = 333.33 ms, over the
 * part, so the export made it 8 — and the next 8 parts came out a frame early.
 */
function exportTransitionFrames(ms: number, aMs: number, bMs: number, fps: number): number {
  const room = Math.min(aMs, bMs), d = Math.min(ms, room)
  if (d < 80) return 0
  const v = d / 1000 / 2 * fps, r = Math.round(v), even = Math.abs(v % 1) === 0.5 && r % 2 ? r - 1 : r
  let sec = 2 * Math.max(1, even) / fps
  while (sec > room / 1000 + 1e-6 && sec > 2 / fps) sec -= 2 / fps
  return Math.round(sec * fps)
}

const slot = (start_ms: number, end_ms: number, more: Partial<TemplateSlot> = {}): TemplateSlot =>
  ({ start_ms, end_ms, layout: 'full', crop: [], speed: 1, transition_in: { type: 'cut', ms: 0 }, score: 1, ...more })
function template(slots: TemplateSlot[], beats: number[] = []): ReelTemplate {
  const end = slots[slots.length - 1].end_ms
  return cleanTemplate({ v: 1, duration_ms: end, aspect: '9:16', fps: 30, kind: 'montage', slots, texts: [],
    music: { tempo: beats.length ? 120 : 0, beats, downbeats: [], score: beats.length ? 0.8 : 0 } })!
}
const fromFrames = (lengths: number[], fps = 30, more: Record<number, Partial<TemplateSlot>> = {}) => {
  let at = 0
  return template(lengths.map((n, i) => { const s = slot(Math.round(at * 1000 / fps), Math.round((at + n) * 1000 / fps), more[i]); at += n; return s }))
}

/** What every timeline must be, and so every first N pieces of one (the pieces left when footage runs out) */
function assertSound(pieces: readonly Piece[], fps: number, label = '') {
  const frame = 1000 / fps
  assert.ok(pieces.length > 0, `${label}: no pieces`)
  assert.equal(pieces[0].start_frame, 0, `${label}: starts at frame 0`)
  assert.equal(pieces[0].start_ms, 0, `${label}: starts at 0 ms`)
  assert.deepEqual(pieces[0].transition_in, { type: 'cut', ms: 0 }, `${label}: the first piece starts with a cut`)
  pieces.forEach((p, i) => {
    const n = p.end_frame - p.start_frame
    assert.ok(n >= 1, `${label} piece ${i}: at least one frame`)
    assert.equal(exportFrames(p.end_ms - p.start_ms, fps), n, `${label} piece ${i}: ${p.end_ms - p.start_ms} ms exports as ${n} frames`)
    // (its ms never after its first frame; before it by less than 1 ms for each cut so far: a length may not round
    // up, so the ms can only fall behind, under 1 ms a piece — r3's 54 pieces: 13 ms at 24 fps, 28 ms at 29.97)
    const behind = p.start_frame * frame - p.start_ms
    assert.ok(behind >= -1e-6 && behind < i + 1e-6, `${label} piece ${i}: its ms ${behind.toFixed(2)} ms before its first frame`)
    if (i) {
      assert.equal(p.start_frame, pieces[i - 1].end_frame, `${label} piece ${i}: no gap or overlap in frames`)
      assert.equal(p.start_ms, pieces[i - 1].end_ms, `${label} piece ${i}: no gap or overlap in ms`)
      assert.ok(p.slot > pieces[i - 1].slot, `${label} piece ${i}: slots in order`)
      // (the export blends half of it each side of the cut: so half of it at most half of either side)
      const room = Math.min(n, pieces[i - 1].end_frame - pieces[i - 1].start_frame) * frame
      assert.ok(p.transition_in.ms <= room + 1e-6, `${label} piece ${i}: half a transition is at most half of either side`)
      if (p.transition_in.type === 'cut') assert.equal(p.transition_in.ms, 0)
      else {
        assert.ok(p.transition_in.ms >= 80, `${label} piece ${i}: a transition the export would drop (under 80 ms) is a cut`)
        const prev = pieces[i - 1]
        assert.equal(exportTransitionFrames(p.transition_in.ms, prev.end_ms - prev.start_ms, p.end_ms - p.start_ms, fps), Math.round(p.transition_in.ms / frame),
          `${label} piece ${i}: the export keeps its ${p.transition_in.ms} ms transition as planned, not cut down`)
      }
    }
  })
}

test('the export\'s frame count, as measured: a length that rounds up takes one frame more', () => {
  assert.equal(exportFrames(1667, 30), 51)
  assert.equal(exportFrames(1666, 30), 50)
  assert.equal(exportFrames(1000, 30), 30)
})

test('Stage 0 clip B planned again: 450 frames, every piece exactly its frames, at speeds 2 and 0.5 too', () => {
  const lengths = [45, 30, 24, 60, 36, 45, 15, 30, 50, 40, 30, 45]
  const t = fromFrames(lengths, 30, { 3: { speed: 2 }, 7: { speed: 0.5 }, 2: { transition_in: { type: 'fade', ms: 300 } } })
  const pieces = planTimeline(t, 30)
  assertSound(pieces, 30, 'clip B')
  assert.deepEqual(pieces.map(p => p.end_frame - p.start_frame), lengths)
  assert.equal(pieces[pieces.length - 1].end_frame, 450)
  assert.deepEqual(pieces.map(p => p.speed), lengths.map((_, i) => i === 3 ? 2 : i === 7 ? 0.5 : 1))
  assert.ok(pieces[8].end_ms - pieces[8].start_ms <= 1666, 'the piece that came out a frame long is no longer rounded up')
})

test('the same plan at 24, 25, 29.97, 50, 59.94 and 60 fps: whole frames, no length ever rounded up', () => {
  const lengths = Array.from({ length: 90 }, (_, i) => 1 + (i * 7) % 23)
  for (const fps of [24, 25, 29.97, 50, 59.94, 60, 23.976]) {
    const pieces = planTimeline(fromFrames(lengths, fps), fps)
    assertSound(pieces, fps, `${fps} fps`)
    assert.deepEqual(pieces.map(p => p.end_frame - p.start_frame), lengths, `${fps} fps: every piece kept its frames`)
  }
})

test('any first N pieces are a timeline on their own', () => {
  const t = fromFrames([20, 3, 40, 9, 31, 12, 2, 60], 30, { 1: { transition_in: { type: 'fade', ms: 900 } }, 4: { transition_in: { type: 'zoomin', ms: 500 } }, 7: { transition_in: { type: 'slideleft', ms: 2000 } } })
  const pieces = planTimeline(t, 30)
  for (let n = 1; n <= pieces.length; n++) assertSound(pieces.slice(0, n), 30, `first ${n}`)
})

test('without beats the cuts stay where the reel has them, within a frame, on every real template', { skip: !existsSync('../out/final/r1_template.json') }, () => {
  const files = [...Array.from({ length: 10 }, (_, i) => `../out/final/r${i + 1}_template.json`), ...Array.from({ length: 7 }, (_, i) => `../out/blind/r${i + 11}_template.json`)]
  for (const f of files) {
    const raw = JSON.parse(readFileSync(f, 'utf8'))
    const t = cleanTemplate(raw.template ?? raw)!
    for (const fps of [t.fps, 30, 25]) {
      const pieces = planTimeline(t, fps)
      assertSound(pieces, fps, `${f} at ${fps}`)
      assert.equal(pieces.length, t.slots.length, `${f} at ${fps}: no slot lost`)
      pieces.forEach((p, i) => assert.ok(Math.abs(p.start_frame * 1000 / fps - t.slots[i].start_ms) <= 1000 / fps / 2 + 1e-6, `${f} at ${fps}: cut ${i} within half a frame`))
      assert.ok(Math.abs(pieces[pieces.length - 1].end_frame * 1000 / fps - t.duration_ms) <= 1000 / fps / 2 + 1e-6, `${f}: ends where the reel ends`)
      assert.deepEqual(planTimeline(t, fps, []), pieces, 'an empty beat list is no beats')
      assert.deepEqual(planTimeline(t, fps, t.music.beats), pieces, 'the reel\'s own beats move nothing')
    }
  }
})

test('with the user\'s music each cut keeps its own distance to the beat: 90 ms before it stays 90 ms before', () => {
  // the reel: a beat every 500 ms, each cut 90 ms before one; the user's song: a beat every 480 ms from 100 ms
  const reelBeats = Array.from({ length: 13 }, (_, i) => i * 500)
  const t = template(Array.from({ length: 12 }, (_, i) => slot(i ? i * 500 - 90 : 0, i < 11 ? (i + 1) * 500 - 90 : 6000)), reelBeats)
  const songBeats = Array.from({ length: 13 }, (_, i) => 100 + i * 480)
  const pieces = planTimeline(t, 30, songBeats)
  assertSound(pieces, 30, 'on new beats')
  for (const p of pieces.slice(1)) {
    const near = songBeats.reduce((a, b) => Math.abs(b - p.start_frame * 1000 / 30) < Math.abs(a - p.start_frame * 1000 / 30) ? b : a)
    assert.ok(Math.abs(p.start_frame * 1000 / 30 - (near - 90)) <= 1000 / 30 / 2 + 1e-6, `cut at frame ${p.start_frame}: 90 ms before ${near}`)
  }
  assert.equal(pieces[pieces.length - 1].end_frame, 180, 'the clip keeps the reel\'s length')
})

test('a cut far from any of the song\'s beats keeps its time; a song that ends early leaves the later cuts as read', () => {
  const reelBeats = Array.from({ length: 9 }, (_, i) => i * 500)
  const t = template([slot(0, 410), slot(410, 910), slot(910, 1410), slot(1410, 3000), slot(3000, 4000)], reelBeats)
  const pieces = planTimeline(t, 30, [0, 520, 1020])
  assertSound(pieces, 30, 'song ends early')
  assert.deepEqual(pieces.map(p => p.start_frame), [0, Math.round(430 * 30 / 1000), Math.round(930 * 30 / 1000), Math.round(1410 * 30 / 1000), 90])
})

test('a slow song that would put two cuts on one beat still gives cuts in order, none of 0 frames', () => {
  const reelBeats = Array.from({ length: 21 }, (_, i) => i * 250)
  const t = template(Array.from({ length: 16 }, (_, i) => slot(i * 250, (i + 1) * 250)), reelBeats)
  const pieces = planTimeline(t, 30, Array.from({ length: 6 }, (_, i) => i * 1000))
  assertSound(pieces, 30, 'slow song')
  assert.equal(pieces[pieces.length - 1].end_frame, 120)
})

test('very short slots: none becomes a piece of no frames; the next slot takes its place', () => {
  const t = template([slot(0, 10), slot(10, 500), slot(500, 512), slot(512, 530), slot(530, 1000)])
  const pieces = planTimeline(t, 30)
  assertSound(pieces, 30, 'short slots')
  assert.deepEqual(pieces.map(p => [p.slot, p.start_frame, p.end_frame]), [[1, 0, 15], [3, 15, 16], [4, 16, 30]])
})

test('a transition longer than its slot is cut down so each half fits in half of the shorter side, in whole frames', () => {
  const t = template([slot(0, 300), slot(300, 1300, { transition_in: { type: 'fade', ms: 1033 } }), slot(1300, 1400, { transition_in: { type: 'zoomin', ms: 500 } }), slot(1400, 3000, { transition_in: { type: 'cut', ms: 200 } })])
  const pieces = planTimeline(t, 30)
  assertSound(pieces, 30, 'long transition')
  assert.deepEqual(pieces[1].transition_in, { type: 'fade', ms: 266 }, 'the 9-frame side: 4 frames each side of the cut')
  assert.deepEqual(pieces[2].transition_in, { type: 'cut', ms: 0 }, 'the 3-frame side: 1 frame each side, 66 ms, under 80 ms: a cut')
  assert.deepEqual(pieces[3].transition_in, { type: 'cut', ms: 0 })
})

test('r13 on QA: a transition after a 10-frame part is shorter than the part, so the export does not cut it down', () => {
  const t = fromFrames([46, 10, 49, 15], 30, { 2: { transition_in: { type: 'smoothleft', ms: 333 } } })
  const pieces = planTimeline(t, 30)
  assertSound(pieces, 30, 'r13 parts 15-18')
  assert.equal(exportTransitionFrames(333, 333, 1633, 30), 8, 'as saved before: the export made 10 frames 8')
  assert.deepEqual(pieces[2].transition_in, { type: 'smoothleft', ms: 266 }, '4 frames each side, inside the 10-frame part')
})

test('a transition is kept in whole frames each side, as the export draws it', () => {
  const t = template([slot(0, 2000), slot(2000, 4000, { transition_in: { type: 'fade', ms: 300 } })])
  const [, b] = planTimeline(t, 30)
  assert.equal(b.transition_in.type, 'fade')
  assert.equal(Math.round(b.transition_in.ms / 2 * 30 / 1000), 4, '300 ms at 30 fps: 4 frames each side (as render.py rounds it)')
  assert.ok(b.transition_in.ms <= 8 * 1000 / 30)
})

test('a single slot is one piece over the whole reel', () => {
  const pieces = planTimeline(template([slot(0, 5000, { transition_in: { type: 'fade', ms: 400 } })]), 30)
  assertSound(pieces, 30, 'one slot')
  assert.deepEqual(pieces.map(p => [p.slot, p.start_frame, p.end_frame, p.start_ms, p.end_ms]), [[0, 0, 150, 0, 5000]])
})

test('slots that do not start at 0 or leave gaps: the timeline starts at 0 with no gap, on the reel\'s own times', () => {
  const t = template([slot(0, 900), slot(1000, 2000)])
  t.slots[0].start_ms = 200
  const pieces = planTimeline(t, 30)
  assertSound(pieces, 30, 'gaps')
  assert.deepEqual(pieces.map(p => [p.start_frame, p.end_frame]), [[0, 30], [30, 60]])
})

/** The first source frame the export reads for a piece from `ms` with h frames read before it (render.py trim_slot:
 * the start written to 3 decimals; a frame at or after it is read) */
function firstFrameRead(ms: number, h: number, fps: number): number {
  const start = Number((ms / 1000 - h / fps).toFixed(3))
  return Math.ceil(start * fps - 1e-9) + 0
}

test('r13 on QA: from 32200 ms with 4 frames read before it the export skipped frame 962; the saved source start reads it', () => {
  assert.equal(firstFrameRead(32200, 4, 30), 963, 'as saved: a frame skipped, the piece a frame early')
  assert.equal(firstFrameRead(32199, 4, 30), 962, 'one ms earlier: exact (rendered and checked, 28 Dec)')
  assert.equal(firstFrameRead(sourceMs(966, 30), 4, 30), 962)
})

test('a piece\'s source start reads exactly its frame and the frames before it, at any frame rate and transition', () => {
  for (const fps of [23.976, 24, 25, 29.97, 30, 50, 59.94, 60])
    for (let f = 0; f < 3000; f++)
      for (const h of [0, 1, 2, 3, 4, 5, 7, 10, 17]) {
        if (f - h < 0) continue
        assert.equal(firstFrameRead(sourceMs(f, fps), h, fps), f - h, `${fps} fps, frame ${f}, ${h} before`)
      }
})
