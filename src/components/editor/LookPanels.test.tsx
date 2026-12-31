// Whether it is seen that something happened: the big picture, and the panel. Run: npx tsx --test src/components/editor/LookPanels.test.tsx
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { enhanceWith, type LookRead } from '@/lib/shared/look'
import { usePlayerStore } from '@/modules/player/store'
import { openLook, setLook, useLookStore } from '@/modules/look/store'
import { ColourPanel, EnhanceVideoPanel, type LookView } from './LookPanels'
import { VideoPreview } from './VideoPreview'

// (a static render reads a store's first state: here the present one)
const html = (el: ReactElement) => { for (const s of [useLookStore, usePlayerStore]) Object.assign(s.getInitialState(), s.getState()); return renderToStaticMarkup(el) }
const table = Buffer.alloc(17 ** 3 * 3, 200).toString('base64'), good = { faults: [], cast: null, light: null, depth: null, noise: 0, sharpen: 0 }
const read = { v: 2, start_ms: 0, end_ms: 9000, mild: { cast: null, light: null, depth: null }, kinds: [good, { ...good, faults: ['dark'], light: table }], shots: Array.from({ length: 9 }, (_, i) => ({ a: i * 1000, b: i * 1000 + 1000, kind: i === 4 ? 1 : 0, steady: null })) } as LookRead
const video = { current: null }, own: LookView = { place: ms => ms, source: at => at, shows: () => 'own', seek() {} }
const words = (h: string) => h.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
const panel = (view = own) => words(html(<EnhanceVideoPanel clipId="c" range={[0, 9000]} part={null} videoUrl="" videoRef={video} view={view} />))
const open = (applied: boolean) => { openLook({ video_id: 'v', look_read: { status: 'done', video_id: 'v', read } }, { enhance: true, colour: true }); if (applied) setLook({ enhance: enhanceWith(read, 0, 9000, ['light'], 'normal'), grade: null, parts: [], trail: { enhance: { at: 1, made: [{ name: 'Brighten', all: enhanceWith(read, 0, 9000, ['light'], 'normal'), parts: [] }] } } }) }

test('the big picture of the editor is drawn with the look, not only the small preview; nothing is laid on it without one', () => {
  const big = () => html(<VideoPreview videoRef={video} videoUrl="x" currentTimeMs={0} activeSegment={null} getPositionAt={() => ({ x: 0, y: 0, w: 1, h: 1 })} activeBoxId={null} onSelectBox={() => {}} onBoxChange={() => {}} />)
  open(false); assert.doesNotMatch(big(), /data-look/)
  open(true); assert.match(big(), /<canvas data-look/)
  useLookStore.setState({ before: true }); assert.doesNotMatch(big(), /data-look/, 'before is held: as filmed')
})

test('before the press it says how many shots and where', () => {
  open(false); assert.match(panel(), /1 of 9 shots is dark\. First at 0:04\. 1 of 9 shots, first at 0:04\. The other 8 are good as they are\. Enhance video/)
})

test('after it: a shot that needed nothing says so and offers a changed one; a changed shot says what was done to it', () => {
  open(true); usePlayerStore.setState({ currentTimeMs: 200 })
  assert.match(panel(), /The shot on screen needed nothing, so it looks the same\. Show a changed shot/)
  usePlayerStore.setState({ currentTimeMs: 4500 }); assert.match(panel(), /Brighter\./); assert.doesNotMatch(panel(), /needed nothing/)
  assert.match(panel({ ...own, shows: () => 'added' }), /was added to the clip\. Only the clip’s own video is enhanced\./)
  usePlayerStore.setState({ currentTimeMs: 0 })
})

test('all of the clip’s own video covered: it is not called good', () => {
  open(false); const t = panel({ ...own, place: () => null }); assert.match(t, /Added footage covers all/); assert.doesNotMatch(t, /already looks good/)
})

test('colour: a graphic on screen says that it keeps its own colours', () => {
  open(false); setLook({ enhance: null, grade: { look: 'cinema', strength: 100 }, parts: [] })
  const at = (shows: LookView['shows']) => words(html(<ColourPanel clipId="c" range={[0, 9000]} part={null} videoUrl="" videoRef={video} view={{ ...own, shows }} />))
  assert.match(at(() => 'graphic'), /graphics keep their own colours/); assert.doesNotMatch(at(() => 'own'), /graphics keep/)
})
