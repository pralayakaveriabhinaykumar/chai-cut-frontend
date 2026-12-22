// Every design the graphics renderer can draw has a name the editor shows (spec 008: "Graphic" told nobody anything)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { GRAPHIC_NAMES, graphicName } from './graphics'

test('every template in public/scenes/scenes.html has a name', () => {
  const html = readFileSync(new URL('../../../public/scenes/scenes.html', import.meta.url), 'utf8')
  const templates = [...new Set([...html.matchAll(/^\s*T\.([a-z_0-9]+)\s*=/gm)].map(m => m[1]))]
  assert.ok(templates.length > 30, `found ${templates.length} templates`)
  const missing = templates.filter(t => !GRAPHIC_NAMES[t])
  assert.deepEqual(missing, [])
})

test('the end card and logos by name; an unknown design is still "Graphic"', () => {
  assert.equal(graphicName({ template: 'endcard' }), 'End card')
  assert.equal(graphicName({ template: 'logos' }), 'Logos')
  assert.equal(graphicName({ template: 'not_a_design' }), 'Graphic')
})
