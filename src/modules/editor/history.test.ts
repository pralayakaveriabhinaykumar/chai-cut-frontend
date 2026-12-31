import { test, before } from 'node:test'
import assert from 'node:assert/strict'

// AI's key words put in by themselves (addToCaptionStyleQuietly, CaptionKeyWords useAutoKeyWords):
// not an undo step, never undone, and the clip stays "not edited" when it wasn't.
//   npx tsx --test src/modules/editor/history.test.ts
before(() => {
  // (startHistory listens for the pointer on the page)
  const g = globalThis as unknown as { window?: unknown }
  g.window ??= { addEventListener() {}, removeEventListener() {} }
})

const wait = (ms: number) => new Promise(r => setTimeout(r, ms))

test('key words put in quietly: no undo step, an undo keeps them, the loaded clip stays unedited', async () => {
  const { useCaptionStore } = await import('@/modules/captions/store')
  const h = await import('./history')
  useCaptionStore.setState({ captionStyle: { color: '#fff' } })
  const stop = h.startHistory()
  const loaded = h.editableSnapshot()

  // AI's key words arrive with nothing edited: the clip as loaded takes them in (what the editor does)
  const untouched = h.sameEditable(h.editableSnapshot(), loaded)
  h.addToCaptionStyleQuietly({ emphasis: { '2600': true } })
  const loadedNow = untouched ? h.editableSnapshot() : loaded
  assert.equal(untouched, true)
  assert.equal(h.useHistory.getState().canUndo, false, 'not an undo step')
  assert.equal(h.sameEditable(h.editableSnapshot(), loadedNow), true, 'the auto-save sees no edit')

  // The user's own edit, then undo: their edit goes, the key words stay
  useCaptionStore.getState().updateCaptionStyle({ color: '#f00' })
  await wait(700)
  assert.equal(h.useHistory.getState().canUndo, true)
  h.undo()
  assert.equal(useCaptionStore.getState().captionStyle.color, '#fff')
  assert.deepEqual(useCaptionStore.getState().captionStyle.emphasis, { '2600': true })
  // …and redo brings the edit back with them
  h.redo()
  assert.equal(useCaptionStore.getState().captionStyle.color, '#f00')
  assert.deepEqual(useCaptionStore.getState().captionStyle.emphasis, { '2600': true })
  stop()
})

test('key words arriving after the user edited (in the middle of a step): kept by every step', async () => {
  const { useCaptionStore } = await import('@/modules/captions/store')
  const h = await import('./history')
  useCaptionStore.setState({ captionStyle: { color: '#fff' } })
  const stop = h.startHistory()
  useCaptionStore.getState().updateCaptionStyle({ color: '#0f0' })
  // (still within the burst)
  h.addToCaptionStyleQuietly({ emphasis: { '1000': true } })
  await wait(700)
  h.undo()
  assert.equal(useCaptionStore.getState().captionStyle.color, '#fff')
  assert.deepEqual(useCaptionStore.getState().captionStyle.emphasis, { '1000': true })
  stop()
})

test('a cleaned sound put on is one step: undo names the version before it, redo the one after, other edits keep theirs', async () => {
  const { useCaptionStore } = await import('@/modules/captions/store')
  const { useSoundVersion } = await import('./soundVersion')
  const h = await import('./history')
  useCaptionStore.setState({ captionStyle: { color: '#fff' } })
  useSoundVersion.setState({ id: null })
  const stop = h.startHistory()
  for (const id of ['v1', 'v2']) { useSoundVersion.setState({ id }); await wait(700) }
  useCaptionStore.getState().updateCaptionStyle({ color: '#0f0' })
  await wait(700)
  useSoundVersion.setState({ id: 'v3' })
  await wait(700)
  const now = () => [useSoundVersion.getState().id, useCaptionStore.getState().captionStyle.color]
  const seen = [now()]
  for (let i = 0; i < 4; i++) { h.undo(); seen.push(now()) }
  assert.deepEqual(seen, [['v3', '#0f0'], ['v2', '#0f0'], ['v2', '#fff'], ['v1', '#fff'], [null, '#fff']])
  for (let i = 0; i < 4; i++) h.redo()
  assert.deepEqual(now(), ['v3', '#0f0'])
  stop()
})

test('sound, picture and colour in one undo history: each undo takes back one step of one tool, and a tool\'s own step back leaves the others', async () => {
  const { useSoundVersion } = await import('./soundVersion')
  const { goTo } = await import('@/lib/shared/look')
  const { useLookStore, setLook, makeEnhance, makeGrade } = await import('@/modules/look/store')
  const h = await import('./history')
  useSoundVersion.setState({ id: null }); setLook(null)
  const stop = h.startHistory()
  const now = () => { const l = useLookStore.getState().look; return [useSoundVersion.getState().id, l?.enhance?.steps.join() ?? null, l?.grade?.look ?? null] }
  const enhance = { steps: ['light'], anyway: [], strength: 'normal' } as never, grade = { look: 'cinema', strength: 60 } as never
  const steps = [() => useSoundVersion.setState({ id: 'v1' }), () => makeEnhance(null, enhance, 'Brighter'), () => makeGrade(null, grade, 'Cinematic'), () => useSoundVersion.setState({ id: 'v2' })]
  const seen = [now()]
  for (const s of steps) { s(); await wait(700); seen.push(now()) }
  assert.deepEqual(seen, [[null, null, null], ['v1', null, null], ['v1', 'light', null], ['v1', 'light', 'cinema'], ['v2', 'light', 'cinema']])
  for (let i = 3; i >= 0; i--) { h.undo(); assert.deepEqual(now(), seen[i]) }
  for (let i = 1; i <= 4; i++) { h.redo(); assert.deepEqual(now(), seen[i]) }
  // each tool's own step back, and the editor's undo of that step
  setLook(goTo(useLookStore.getState().look, 'enhance', 0)); await wait(700); assert.deepEqual(now(), ['v2', null, 'cinema'])
  setLook(goTo(useLookStore.getState().look, 'grade', 0)); await wait(700); assert.deepEqual(now(), ['v2', null, null])
  h.undo(); assert.deepEqual(now(), ['v2', null, 'cinema']); h.undo(); assert.deepEqual(now(), ['v2', 'light', 'cinema'])
  useSoundVersion.setState({ id: 'v1' }); await wait(700); assert.deepEqual(now(), ['v1', 'light', 'cinema'])
  stop()
})
