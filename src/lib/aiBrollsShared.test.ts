// B-roll v2 task 9.4 (NEXT_PUBLIC_BROLL_SHARED): the editor's note of an AI B-roll — why the plan chose it, its size's reasons,
// and the note kept in step with the parts (an Undo of a swap or a size change). Run: npx tsx --test src/lib/aiBrollsShared.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cleanAiBroll, followParts, isAiPicture, brollSharedOn, type AiBrollInfo } from './aiBrolls'

const vid = (ref: string) => ({ ref, provider: 'pixabay', title: ref, thumb: 'https://cdn.pixabay.com/video/7/t.jpg', preview: 'https://cdn.pixabay.com/video/7/p.mp4', url: 'https://cdn.pixabay.com/video/7/v.mp4', width: 1280, height: 720, duration: 9 })
const AI = 'ai:11111111-2222-4333-8444-555555555555'
const raw = { kind: 'video', start_ms: 1000, end_ms: 4000, said: 'a farmer ploughs', queries: ['plough'], alts: [vid('pixabay:1'), vid('pixabay:2')], at: 0,
  chose: 'The plan chose it: the line needs a picture (3 of 3); it fits it well (0.82); stock video; full screen: the picture is the point here.',
  size: { points: 2, why: ['one person on screen', 'a thing, not a face'], full_video: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' } }
const on = <T>(f: () => T) => { process.env.NEXT_PUBLIC_BROLL_SHARED = 'on'; try { return f() } finally { delete process.env.NEXT_PUBLIC_BROLL_SHARED } }

test('9.4: switch off, the note is as today — no chose, no size kept', () => {
  assert.equal(brollSharedOn(), false)
  const b = cleanAiBroll(raw)!
  assert.ok(!('chose' in b) && !('size' in b) && !('shown' in b))
})

test('9.4: switch on, why the plan chose it and its size\'s reasons are kept (made safe)', () => on(() => {
  assert.equal(brollSharedOn(), true)
  const b = cleanAiBroll({ ...raw, shown: { 'pixabay:1': ['v-1'], 'bad ref with spaces and more': 'x' } })!
  assert.equal(b.chose, raw.chose)
  assert.deepEqual(b.size, raw.size)
  assert.deepEqual(b.shown, { 'pixabay:1': ['v-1'] })
  const junk = cleanAiBroll({ ...raw, chose: 7, size: { points: 'x', why: 'no', full_video: '../x' } })!
  assert.ok(!('chose' in junk))
  assert.deepEqual(junk.size, { points: 0, why: [] })
}))

const info = (over: Partial<AiBrollInfo> = {}): AiBrollInfo => ({ ...(cleanAiBroll(raw)!), ...over })

test('9.4: an undone swap puts the note back — which picture shows is read from the part', () => on(() => {
  // (first sight: what shows is remembered as the note's pick)
  let notes = followParts({ s1: info() }, () => ({ video: 'v-1', size: 'full' }))
  assert.deepEqual(notes.s1.shown, { 'pixabay:1': ['v-1'] })
  // (the swap: the editor says what it put in)
  notes = { s1: { ...notes.s1, at: 1, shown: { ...notes.s1.shown, 'pixabay:2': ['v-2'] } } }
  assert.equal(followParts(notes, () => ({ video: 'v-2', size: 'full' })), notes, 'in step: the same object (no render loop)')
  // (Undo: the part shows the first video again — the note follows)
  const back = followParts(notes, () => ({ video: 'v-1', size: 'full' }))
  assert.equal(back.s1.at, 0)
}))

test('9.4: the size follows the part — a Split is a half, a Vertical full; attached and pop are left alone', () => on(() => {
  assert.equal(followParts({ s1: info() }, () => ({ video: 'v-1', size: 'half' })).s1.format, 'half')
  assert.ok(!('format' in followParts({ s1: info({ format: 'half' }) }, () => ({ video: 'v-1', size: 'full' })).s1))
  assert.equal(followParts({ s1: info({ format: 'attached' }) }, () => ({ video: 'v-1', size: null })).s1.format, 'attached')
  assert.equal(followParts({ s1: info({ format: 'pop' }) }, () => null).s1.format, 'pop')
}))

test('9.4: a note whose part is gone (removed, Undo may bring it back) is kept as it is', () => on(() => {
  const n = { s1: info() }
  assert.equal(followParts(n, () => null), n)
}))

test('9.4: an AI picture swapped to a stock video is no longer counted as AI (the label follows what shows)', () => {
  const b = { source: 'ai picture' as const, alts: [{ ...vid(AI), provider: 'ai' }, vid('pixabay:1')], at: 0 }
  assert.equal(isAiPicture(b), true)
  assert.equal(on(() => isAiPicture({ ...b, at: 1 })), false)
  assert.equal(isAiPicture({ ...b, at: 1 }), true, 'switch off: as today')
})
