// Effects & styles (14 Dec 2026): every style builds a scene the renderer takes, a graphic follows its bar's length,
// a project's graphics give the look to match.
// Run: npx tsx --test src/lib/shared/graphicLibrary.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { GRAPHIC_STYLES, graphicNeedMs, lookInUse, newGraphic, timedGraphic } from './graphicLibrary'
import { graphicFields } from './graphics'

const looks = JSON.parse(readFileSync(join(process.cwd(), 'public', 'scenes', 'looks.json'), 'utf8')).looks as Record<string, Record<string, unknown>>
const page = readFileSync(join(process.cwd(), 'public', 'scenes', 'scenes.html'), 'utf8')

test('every style is a template the renderer has, with words to change, in every look', () => {
  assert.ok(GRAPHIC_STYLES.length >= 10)
  assert.equal(new Set(GRAPHIC_STYLES.map(s => s.id)).size, GRAPHIC_STYLES.length)
  for (const s of GRAPHIC_STYLES) {
    assert.ok(page.includes(`T.${s.template} = `), `the renderer has no template ${s.template}`)
    for (const [id, look] of Object.entries(looks)) {
      const g = newGraphic(s, look, id)
      assert.equal(g.edited, true)
      assert.equal(g.spec.template, s.template)
      assert.equal(g.spec.duration_ms, s.ms)
      assert.equal(g.spec.transparent, true)
      assert.equal((g.spec.look as { id: string }).id, id)
    }
    assert.ok(graphicFields(newGraphic(s, looks.cyan_midnight, 'cyan_midnight').spec).length > 0, `${s.id}: no words to change`)
  }
  // (the style's own data is never shared with a graphic made from it)
  const a = newGraphic(GRAPHIC_STYLES[0], looks.cyan_midnight, 'x')
  ;(a.spec.data as { items: { value: string }[] }).items[0].value = 'changed'
  assert.notEqual((GRAPHIC_STYLES[0].data as { items: { value: string }[] }).items[0].value, 'changed')
})

test('a graphic follows its bar: longer, or much shorter, it is drawn again to the new length; a nudge is not', () => {
  const g = { ...newGraphic(GRAPHIC_STYLES[0], looks.cyan_midnight, 'x'), edited: false }
  assert.equal(timedGraphic(g, 3000), g)
  assert.equal(timedGraphic(g, 3030), g)
  assert.equal(timedGraphic(g, 2900), g)
  const longer = timedGraphic(g, 5000)
  assert.equal(longer.spec.duration_ms, 5000)
  assert.equal(longer.edited, true)
  assert.equal(timedGraphic(g, 1500).spec.duration_ms, 1500)
  assert.equal(graphicNeedMs({ start_ms: 1000, end_ms: 4000, source_offset_ms: 500 }), 3500)
})

test("a pro edit's graphics give the look new ones match", () => {
  assert.equal(lookInUse([{ graphic: null }]), null)
  const g = newGraphic(GRAPHIC_STYLES[1], looks.royal_navy, 'royal_navy')
  const m = lookInUse([{ graphic: null }, { graphic: g }])
  assert.equal(m?.id, 'royal_navy')
  assert.equal((m?.look.palette as Record<string, string>).accent, (looks.royal_navy.palette as Record<string, string>).accent)
})
