// The Sub-edit panel draws in each of its states (components/editor/SubEditPanel.tsx)
// Run: npx tsx --test src/components/editor/SubEditPanel.test.tsx
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import type { SegmentLocal } from '@chai-cut/shared'
import { SubEditPanel, keepReading } from './SubEditPanel'
import { useEditorStore } from '@/modules/editor/store'
import { keepPlan, useSubEditStore, withDefaults } from '@/modules/editor/subedit'
import type { Cast } from '@/server/subedit/types'
import { planClip, summaryOf } from '@/server/services/subeditPlan'

const cast = JSON.parse(readFileSync(join(process.cwd(), 'src/server/subedit/__tests__/scene-cast.json'), 'utf8')) as Cast
// (the panel gets who is in the reading, never the reading: subjects.ts subEditReading)
const read = summaryOf(cast)
const section = { id: 'a', start_ms: 0, end_ms: 40000, layout: 'vertical', sort_order: 0, crop_boxes: [{ id: 'a-b', slot_index: 0, source_video_id: null, source_offset_ms: 0, keyframes: [] }] } as unknown as SegmentLocal
const props = { videoUrl: null, mainVideoId: 'main', savedRange: [0, 40000] as [number, number], srcMs: 12000, pause: () => {} }
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
// (drawn on the server, the stores are read as they started: the state each test needs is put there)
const editorAs = (patch: Partial<ReturnType<typeof useEditorStore.getState>>) => Object.assign(useEditorStore.getInitialState(), patch)
const choicesAs = (options: ReturnType<typeof useSubEditStore.getState>['options']) => Object.assign(useSubEditStore.getInitialState(), { options })

test('never Sub-edited: what it does, the footage and the button', () => {
  editorAs({ segments: [section], keyframes: {}, trims: [], clipRange: null })
  choicesAs(null)
  const t = text(renderToStaticMarkup(<SubEditPanel clipId="c1" {...props} />))
  assert.match(t, /Finds everyone in the clip/)
  assert.match(t, /Footage/)
  assert.match(t, /Sub-edit this clip/)
  assert.doesNotMatch(t, /· ready/)
})

test('a reading kept but not planned yet: the button says it is ready', () => {
  keepReading('c2', { saved: { options: { style: 'podcast' } }, read })
  choicesAs(null)
  assert.match(text(renderToStaticMarkup(<SubEditPanel clipId="c2" {...props} />)), /Sub-edit this clip · ready/)
})

test('Sub-edited: this shot, cutaways, the people found, the choices and the check line', () => {
  keepReading('c3', { saved: { options: {} }, read })
  const options = withDefaults({})
  // (the server's plan of these choices, as if it had answered already)
  keepPlan('c3', [0, 40000], options, planClip(cast, options, [0, 40000]))
  choicesAs(options)
  const t = text(renderToStaticMarkup(<SubEditPanel clipId="c3" {...props} />))
  for (const want of [/This shot/, /Whole picture/, /Cutaways/, /Automatic/, /Found \d+ people/, /Two of them are the same person/, /When someone talks for a long time/, /Full screen on them/, /Only [A-Z]/, /Every frame checked|couldn’t be framed perfectly/, /Read the clip again/]) {
    assert.match(t, want)
  }
})

test('the clip’s ends moved past its reading: it says so', () => {
  keepReading('c4', { saved: { options: {} }, read })
  editorAs({ clipRange: [0, 50000] })
  choicesAs(withDefaults({}))
  assert.match(text(renderToStaticMarkup(<SubEditPanel clipId="c4" {...props} />)), /moved since it was read/)
  editorAs({ clipRange: null })
})

test('Sub-edited, the server’s plan not back yet: the choices show, the check line waits', () => {
  keepReading('c5', { saved: { options: {} }, read })
  editorAs({ clipRange: null })
  choicesAs(withDefaults({ style: 'film' }))
  const t = text(renderToStaticMarkup(<SubEditPanel clipId="c5" {...props} />))
  assert.match(t, /Found \d+ people/)
  assert.doesNotMatch(t, /Every frame checked|couldn’t be framed perfectly/)
  assert.doesNotMatch(t, /This shot/)
})
