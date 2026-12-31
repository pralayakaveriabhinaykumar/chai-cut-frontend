// What the Clean sound panel says. Run: npx tsx --test src/components/editor/CleanSoundPanel.test.tsx
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'
import type { CleanSoundView } from '@/lib/shared/cleanSound'
import { CleanSoundPanel } from './CleanSoundPanel'

const v = { id: 'v', steps: ['noise' as const], strength: 'normal' as const, said: ['Removed background noise'], start_ms: 0, end_ms: 9000 }
const run = { id: 'r', status: 'done' as const, step: null, changed: false, said: ['There was nothing here for that to change, so your sound is as it was.'], error: null }
const base: CleanSoundView = { run, sound: null, trail: [], at: 0, kept: [], price: null, measure: { status: 'done', strength: 'normal', nothing: 'Good.', error: null, steps: [{ id: 'noise', suggested: true, why: 'x' }] } }
const text = (o: Partial<CleanSoundView>, running = false) => renderToStaticMarkup(<CleanSoundPanel clipId="c" view={{ ...base, ...o }} clip={{ start_ms: 0, end_ms: 9000 }} running={running} busy={false} error={null}
  listen={null} playing={false} muted={false} onMeasure={() => {}} onStart={() => {}} onStop={() => {}} onGo={() => {}} onListen={() => {}} />).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

test('a press that changed nothing says the cleaning before it is still on, and that it cost nothing', () => {
  const on = { sound: { ...v, url: 'u', before_lufs: null, after_lufs: null }, trail: [v], kept: [v], at: 1 }
  assert.match(text({ ...on, price: 2 }), /Your last change did nothing.*The cleaning you made before is still on\. No credits were used\./)
  assert.doesNotMatch(text(on), /as it was|credits/)
  assert.match(text({ price: 2 }), /your sound is as it was\. No credits were used\./)
})

test('while it works it says which part of the work it is at', () => {
  const at = (step: string) => text({ run: { ...run, status: 'running', changed: null, step } }, true)
  assert.match(at('listening'), /Listening to the clip…/)
  assert.match(at('cleaning'), /Cleaning the voice…/)
  assert.match(at('levelling'), /Setting the level…/)
})
