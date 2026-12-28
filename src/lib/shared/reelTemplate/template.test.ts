import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { templateOf } from '../../../modules/captions/templates'
import { TRANSITION_KINDS } from '../transitionKinds'
import { REEL_CAPTION_STYLES, REEL_TRANSITIONS } from './names'
import { cleanTemplate } from './template'

const small = { v: 1, duration_ms: 2000, aspect: '9:16', fps: 30, kind: 'montage', slots: [{ start_ms: 0, end_ms: 2000, layout: 'full', transition_in: { type: 'cut', ms: 0 }, score: 1 }] }

test('a saved template reads back the same, and unknown names fall back to plain ones', () => {
  const t = cleanTemplate({ ...small, slots: [{ ...small.slots[0], layout: 'sideways', transition_in: { type: 'explode', ms: 9e9 } }] })!
  assert.equal(t.slots[0].layout, 'full')
  assert.deepEqual(t.slots[0].transition_in, { type: 'cut', ms: 3000 })
  assert.deepEqual(cleanTemplate(JSON.parse(JSON.stringify(t))), t)
})
test('a template of another version, an empty one or a broken one is refused', () => {
  for (const bad of [null, 'x', {}, { ...small, v: 2 }, { ...small, slots: [] }]) assert.equal(cleanTemplate(bad), null)
})
test('every transition and caption style a template may name is one our editor has', () => {
  assert.deepEqual(REEL_TRANSITIONS.filter(t => t !== 'cut' && !(TRANSITION_KINDS as readonly string[]).includes(t)), [])
  assert.deepEqual(REEL_CAPTION_STYLES.filter(s => !templateOf({ template: s } as never)), [])
})
test('the checker and the names are the same text as the worker\'s, where the worker is beside us', { skip: !existsSync('../worker/src/lib/reelTemplate.ts') }, () => {
  const read = (f: string) => readFileSync(f, 'utf8').replace(/\r/g, '')
  const from = (s: string) => s.slice(s.indexOf('/** A template as it may be used'))
  assert.equal(from(read('src/lib/shared/reelTemplate/template.ts')), from(read('../worker/src/lib/reelTemplate.ts')))
  assert.equal(read('src/lib/shared/reelTemplate/names.ts'), read('../worker/src/lib/reelNames.ts'))
})
