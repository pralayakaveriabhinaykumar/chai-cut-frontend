// The enhancement panel in each of its states. Run: npx tsx --test src/components/editor/EnhancePanel.test.tsx
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { EnhancePanel, type EnhancePanelProps } from './EnhancePanel'

const steps = [{ id: 'a', name: 'Alpha', says: 'does a', suggested: true, why: 'There is an a.' }, { id: 'b', name: 'Beta', says: 'does b', suggested: false, why: null }]
const base: EnhancePanelProps = {
  id: 'x:1', action: 'Fix it', steps, measuring: 'Looking…', onMeasure() {}, nothing: 'All good already.', strengths: [{ id: 'n', name: 'Normal', says: 'usual' }], suggestedStrength: 'n', risk: '',
  now: null, price: null, busy: false, working: null, onStop() {}, error: null, onApply() {}, made: () => false, trail: { at: 0, names: [] }, onGo() {}, original: 'Back to the start',
}
const html = (o: Partial<EnhancePanelProps> = {}) => renderToStaticMarkup(<EnhancePanel {...base} {...o} />).replace(/<!-- -->/g, '')
const text = (o: Partial<EnhancePanelProps> = {}) => html(o).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

test('suggested on top with its reason and the one button; everything below', () => {
  const t = text()
  assert.match(t, /Suggested for this clip Alpha There is an a\. Fix it.*Everything you can do Alpha.*Beta/)
  assert.doesNotMatch(t, /credit/i)
  assert.match(text({ steps: steps.map(s => ({ ...s, suggested: false })) }), /All good already\./)
  assert.match(text({ steps: null }), /Looking…/)
  assert.match(text({ steps: null, measureError: 'No luck.' }), /No luck\. Try again/)
})

test('how much of the clip needs it, and where, is said above the button; not when nothing is suggested', () => {
  assert.match(text({ where: '6 of 58 parts, first at 0:12.' }), /There is an a\. 6 of 58 parts, first at 0:12\. Fix it/)
  assert.doesNotMatch(text({ where: '6 of 58 parts.', steps: steps.map(s => ({ ...s, suggested: false })) }), /6 of 58/)
})

test('the price is on the button before the press, with the word on undo once; a version made already costs nothing', () => {
  const t = text({ price: 2 })
  assert.match(t, /Fix it · 2 credits/)
  assert.equal(t.match(/Credits aren’t returned if you undo\./g)?.length, 1)
  assert.match(text({ price: 1 }), /Fix it · 1 credit /)
  assert.doesNotMatch(text({ price: 2, made: () => true }), /· 2 credits/)
})

test('back, forward and the original, from wherever the clip is', () => {
  const off = (h: string, name: string) => new RegExp(`disabled=""[^>]*>${name}<`).test(h)
  const mid = html({ trail: { at: 2, names: ['one', 'two', 'three'] }, now: { steps: ['a'], strength: 'n' } })
  assert.match(mid, /Change 2 of 3: two/)
  assert.deepEqual(['Step back', 'Step forward', 'Back to the start'].map(n => off(mid, n)), [false, false, false])
  const start = html({ trail: { at: 0, names: ['one'] } })
  assert.deepEqual(['Step back', 'Step forward', 'Back to the start'].map(n => off(start, n)), [true, false, true])
  assert.match(html({ trail: { at: 0, names: ['one'] }, working: 'Busy.' }), /Stop</)
})

test('what is on is said to be done, and can be done again only when the clip changed since', () => {
  const on = { now: { steps: ['a'], strength: 'n' }, trail: { at: 1, names: ['one'] } }
  assert.match(html(on), /disabled=""[^>]*>Done</)
  const again = html({ ...on, again: 'The clip is longer now.' })
  assert.match(again, /The clip is longer now\./)
  assert.doesNotMatch(again, />Done</)
})

test('no word of any one tool is in it', () => {
  for (const f of ['src/components/editor/EnhancePanel.tsx', 'src/modules/editor/enhance.ts']) {
    const code = readFileSync(join(process.cwd(), f), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
    assert.doesNotMatch(code, /sound|noise|voice|video|colou?r (grade|grading)|loud/i)
  }
})
