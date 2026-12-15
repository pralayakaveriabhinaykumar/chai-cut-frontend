// A pro edit's graphics, editable in the editor (14 Dec 2026): the words found and changed, colours, what is saved
// (cleaned: an icon's markup may not carry a script), and the editor's renderer copy matching its version stamp.
// Run: npx tsx --test src/lib/shared/graphics.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { cleanMarkup, graphicColour, graphicFields, graphicForSave, sceneForPreview, withGraphicColour, withGraphicText, withPath } from './graphics'
import type { GraphicLayer } from './types'

const card = (): GraphicLayer => ({
  v: 1, renderer: 'abc',
  spec: {
    template: 'card_pair', duration_ms: 3000, width: 1080, height: 1920, transparent: true,
    data: { accent: 1, place: { x: 0, y: 0.55, name: 'low', scale: 1 }, items: [
      { label: 'PRODUCT', title: 'Strong Quality', value: '100%', _icon: { svg: '<path d="M0 0"/>' } },
      { label: 'MARKETING', title: 'Influencer Boost', value: 'UNSTOPPABLE', break_out: true },
    ] },
    look: { palette: { accent: '#C8FF00', text: '#F4F4F6', accent_on_video: '#C8FF00' } },
    glass_image: { r2: 'pro_edits/j/glass.jpg', url: 'https://r2.example/glass.jpg?sig=1' },
  },
})

test('every word a creator would change is found, in reading order, with a name', () => {
  const f = graphicFields(card().spec)
  assert.deepEqual(f.map(x => [x.path, x.label, x.value]), [
    ['items.0.label', 'Label 1', 'PRODUCT'], ['items.0.title', 'Title 1', 'Strong Quality'], ['items.0.value', 'Value 1', '100%'],
    ['items.1.label', 'Label 2', 'MARKETING'], ['items.1.title', 'Title 2', 'Influencer Boost'], ['items.1.value', 'Value 2', 'UNSTOPPABLE'],
  ])
})

test('a word changed: only that word, the graphic marked edited (the export draws it again), the original untouched', () => {
  const g = card()
  const h = withGraphicText(g, 'items.1.value', 'FREE')
  assert.equal((h.spec.data as { items: { value: string }[] }).items[1].value, 'FREE')
  assert.equal((g.spec.data as { items: { value: string }[] }).items[1].value, 'UNSTOPPABLE')
  assert.equal(h.edited, true)
  assert.equal((h.spec.data as { items: { label: string }[] }).items[0].label, 'PRODUCT')
})

test('a path can never reach the prototype', () => {
  const o = { a: 1 }
  assert.equal(withPath(o, '__proto__.polluted', 'x'), o)
  assert.equal(({} as Record<string, unknown>).polluted, undefined)
})

test('a colour changed: the look\'s palette (the accent on video with it), only a real hex', () => {
  const g = card()
  const h = withGraphicColour(g, 'accent', '#ff3366')
  assert.equal(graphicColour(h, 'accent'), '#FF3366')
  assert.equal(h.spec.look?.palette?.accent_on_video, '#FF3366')
  assert.equal(h.edited, true)
  assert.equal(withGraphicColour(g, 'accent', 'red; background:url(x)'), g)
  assert.equal(graphicColour({ v: 1, spec: {} }, 'surface'), '#16161C')
})

test('saved: pictures by key only (the signed link expires), the measured box kept, nothing extra', () => {
  const g = { ...card(), box: [0.1, 0.2, 0.8, 0.15] as [number, number, number, number] }
  const s = graphicForSave(g)!
  assert.deepEqual(s.spec.glass_image, { r2: 'pro_edits/j/glass.jpg' })
  assert.deepEqual(s.box, [0.1, 0.2, 0.8, 0.15])
  assert.equal(s.renderer, 'abc')
  assert.equal(graphicForSave(null), null)
  assert.equal(graphicForSave({ v: 1, spec: [] as never }), null)
})

test('saved: an icon carrying a script, an event handler or a javascript: link comes out harmless', () => {
  const g = card()
  ;(g.spec.data as { items: { _icon: { svg: string } }[] }).items[0]._icon.svg =
    '<path d="M0 0" onload="steal()"/><script>steal()</script><a href="javascript:steal()">x</a><foreignObject><img src=x onerror=steal()></foreignObject>'
  const svg = (graphicForSave(g)!.spec.data as { items: { _icon: { svg: string } }[] }).items[0]._icon.svg
  assert.doesNotMatch(svg, /script|onload|onerror|javascript:|foreignObject/i)
  assert.match(svg, /<path d="M0 0"/)
  assert.equal(cleanMarkup('<svg><path d="M1 1"/></svg>'), '<svg><path d="M1 1"/></svg>')
  // (plain words keep their characters: the renderer writes them as text)
  assert.equal(cleanMarkup('< 5 min'), '< 5 min')
})

test('the live renderer gets the pictures as their signed links', () => {
  const p = sceneForPreview(card().spec)
  assert.equal(p.glass_image, 'https://r2.example/glass.jpg?sig=1')
  assert.equal(sceneForPreview({ glass_image: { r2: 'k' } }).glass_image, undefined)
})

test("the editor's copy of the renderer is the one its version stamp names (scripts/sync-scenes.mjs)", () => {
  const dir = join(process.cwd(), 'public', 'scenes')
  if (!existsSync(join(dir, 'version.json'))) return
  const { renderer } = JSON.parse(readFileSync(join(dir, 'version.json'), 'utf8'))
  const page = readFileSync(join(dir, 'scenes.html'), 'utf8'), cut = page.indexOf("// ── the editor's live preview")
  const hash = createHash('sha256').update(cut >= 0 ? page.slice(0, cut) : page).digest('hex').slice(0, 16)
  assert.equal(hash, renderer, 'public/scenes/scenes.html was changed by hand: run node scripts/sync-scenes.mjs <worker repo>')
  assert.ok(existsSync(join(dir, 'vendor', 'three.min.js')))
})

test("a part's full-screen graphic survives loading into the editor (left out, the next save wiped it)", async () => {
  const { rowsToLocal } = await import('../../modules/editor/utils')
  const g = card()
  const [seg] = rowsToLocal([{ id: 's1', clip_id: 'c', start_ms: 0, end_ms: 3000, layout: 'vertical', sort_order: 0,
    crop_boxes: [{ id: 'b1', segment_id: 's1', slot_index: 0, source_video_id: 'v1', source_offset_ms: 0, graphic: g, box_keyframes: [] }] }] as never)
  assert.deepEqual((seg as { crop_boxes: { graphic?: unknown }[] }).crop_boxes[0].graphic, g)
})

test('a piece changed on its own: merged into its edits, cleared back to the design, only real piece names', async () => {
  const { withPieceEdit, withoutPieceEdits, pieceEdits, hexOf } = await import('./graphics')
  const g = { ...card(), edited: false }
  const a = withPieceEdit(g, '0.1', { w: 520, radius: 60 })
  const b = withPieceEdit(a, '0.1', { w: 600, bg: '#111111' })
  assert.deepEqual(pieceEdits(b)['0.1'], { w: 600, radius: 60, bg: '#111111' })
  assert.equal(b.edited, true)
  assert.equal(pieceEdits(g)['0.1'], undefined)                              // (the original untouched)
  assert.deepEqual(pieceEdits(withPieceEdit(b, '0.1', { w: undefined }))['0.1'], { radius: 60, bg: '#111111' })
  assert.equal(withPieceEdit(b, '__proto__', { w: 1 }), b)                   // (not a piece name: nothing changes)
  const c = withPieceEdit(b, '0.1.1', { font_size: 110 })
  assert.deepEqual(Object.keys(pieceEdits(withoutPieceEdits(c, '0.1'))), ['0.1.1'])
  assert.deepEqual(pieceEdits(withoutPieceEdits(c)), {})
  // (words found for the Graphic panel's word fields never include the piece edits)
  assert.ok(graphicFields(c.spec).every(f => !f.path.startsWith('_edits')))
  assert.equal(hexOf('rgb(255, 51, 85)'), '#FF3355')
  assert.equal(hexOf('rgba(0, 0, 0, 0)'), '#000000')
})

test('words typed on the preview: into the graphic\'s own field when they are one, else onto the piece; hidden pieces listed', async () => {
  const { withPieceText, withPieceEdit, pieceEdits, hiddenPieces, graphicFields } = await import('./graphics')
  const g = card()
  // "UNSTOPPABLE" is a card's value: the field changes (the template lays it out again), no piece edit
  const a = withPieceText(g, { path: '0.1.1', text: 'UNSTOPPABLE' }, 'LIMITLESS')
  assert.ok(graphicFields(a.spec).some(f => f.value === 'LIMITLESS'))
  assert.deepEqual(pieceEdits(a), {})
  // a word that is no field (drawn by the template itself): set on the piece
  const b = withPieceText(g, { path: '0.0.3', text: 'Step 1' }, 'Step one')
  assert.deepEqual(pieceEdits(b)['0.0.3'], { text: 'Step one' })
  assert.equal(b.edited, true)
  const c = withPieceEdit(withPieceEdit(b, '0.1', { hidden: true }), '0.0', { w: 300 })
  assert.deepEqual(hiddenPieces(c), ['0.1'])
})

test('a click on a graphic picks the smallest piece under it (a word before the card round it)', async () => {
  const { pieceUnder } = await import('../../modules/editor/graphicBoxes')
  const piece = (path: string, rect: [number, number, number, number]) => ({ path, kind: 'box' as const, text: '', cls: '', rect, font_size: 0, weight: 400, color: '', bg: '', radius: 0, w: 0, h: 0 })
  const ps = [piece('0', [0.1, 0.5, 0.8, 0.3]), piece('0.1', [0.2, 0.55, 0.3, 0.2]), piece('0.1.1', [0.25, 0.6, 0.2, 0.05])]
  assert.equal(pieceUnder(ps, 0.3, 0.62)?.path, '0.1.1')
  assert.equal(pieceUnder(ps, 0.3, 0.7)?.path, '0.1')
  assert.equal(pieceUnder(ps, 0.8, 0.75)?.path, '0')
  assert.equal(pieceUnder(ps, 0.5, 0.1), null)
})
