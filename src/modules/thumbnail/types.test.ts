import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { rowsList, wrapRow } from './pen'
import { asDrawn, cleanChoice, COVER_PICTURES, DESIGN_BASE, STICKERS, styleOrder, textsOf, type Design, type ThumbPlan } from './types'

const plan: ThumbPlan = { tone: 'warning', text: { top: 'Never stop', key: 'medicines', bottom: 'early' }, question: null, number: null, topic: '', label: '', strip: '', stickers: ['pill'] }
test('no designs, no covers: the 20 pre-built styles are gone', () => {
  assert.deepEqual(styleOrder(plan), [])
  // (one of the 20 picked before they went: the first design)
  assert.equal(cleanChoice({ style: 1 }).style, null); assert.deepEqual(cleanChoice({ style: 1, custom: { 1: { o: {}, items: [] } } }).custom, undefined)
})
test('without a number the words keep their reading order; typed words win, an emptied one too', () => {
  const t = textsOf(plan, null, null)
  assert.deepEqual([t.n, t.nTop, t.nBottom], ['Never stop', 'medicines', 'early'])
  assert.equal(textsOf(plan, { style: 1, photo: 0, sticker: null, texts: { bottom: '' } }, null).bottom, '')
})
test('a long row wraps without losing a word', () => {
  const s = 'never ever stop taking your sugar medicines without asking a doctor'
  assert.equal(wrapRow(s).join(' '), s); assert.ok(wrapRow(s).length > 1)
  assert.deepEqual(rowsList({ top: '', key: '', bottom: '' }), { rows: [], key: -1, ids: [] })
  assert.deepEqual(rowsList({ top: 'a', key: 'b', bottom: '' }).ids, ['top', 'key'])
})
test('what the browser sends is made safe', () => {
  assert.deepEqual(cleanChoice({ style: 99, photo: -3, texts: { key: 'a'.repeat(200), evil: 'x' }, sticker: '../../x' }), { style: null, photo: 0, texts: { key: 'a'.repeat(60) }, sticker: null })
  assert.deepEqual(cleanChoice(null), { style: null, photo: 0, texts: {}, sticker: null })
})
test('every sticker has its picture', () => { for (const s of STICKERS) assert.ok(existsSync(`public/thumbnail/stickers/${s}.webp`), s) })
test('a title line own look is kept; anything else is dropped', () => {
  const look = { color: '#ff0000', color2: '#ffd60a', font: 'serif', caps: 'lower', outline: null, outlineW: 24, shadow: 'glow', shadowColor: '#00ff00', bg: '#000000', alpha: .5, s: 1.4, r: .2, dx: 30 }
  const kept = cleanChoice({ style: DESIGN_BASE, custom: { [DESIGN_BASE]: { o: { key: look, top: { font: 'comic', caps: 'shout', outline: 'red', outlineW: 999, shadow: 'fire', alpha: 7, bg: 'url(x)' } }, items: [] } } }).custom![DESIGN_BASE].o
  assert.deepEqual(kept.key, look)
  assert.deepEqual(kept.top, { outlineW: 60, alpha: 1 })
})
test('a line set in a font of the list keeps it; a font not on it is dropped', () => {
  const o = cleanChoice({ style: DESIGN_BASE, custom: { [DESIGN_BASE]: { o: { key: { font: 'Ramabhadra' }, top: { font: 'Bebas Neue' }, bottom: { font: 'Comic Sans MS' } }, items: [] } } }).custom![DESIGN_BASE].o
  assert.equal(o.key.font, 'Ramabhadra'); assert.equal(o.top.font, 'Bebas Neue'); assert.equal(o.bottom.font, undefined)
})

test('the covers are the AI designs; a design id is kept as a choice, with its changes', async () => {
  const { fieldsOf, styleName } = await import('./types')
  const d = { name: 'Stage reveal', idea: '', words: 'question', place: 'bottom', font: 'heavy', text: '#ffffff', key: '#ffd60a', accent: '#e8121d', holder: 'banner',
    back: { kind: 'blur', colors: ['#000000', '#111111'], dark: 0 }, people: [], outline: null, chip: 'label', sticker: false } as const
  const plan = { tone: 'warning', text: { top: 'a', key: 'b', bottom: 'c' }, question: null, number: null, topic: '', label: '', strip: '', stickers: [], designs: [d, d] } as unknown as ThumbPlan
  assert.deepEqual(styleOrder(plan), [DESIGN_BASE, DESIGN_BASE + 1])
  assert.equal(styleName(plan, DESIGN_BASE + 1), 'Stage reveal'); assert.deepEqual(fieldsOf(plan, DESIGN_BASE), ['label', 'qTop', 'qKey', 'qBottom'])
  const c = cleanChoice({ style: DESIGN_BASE + 1, custom: { [DESIGN_BASE + 1]: { o: { holder: { dx: 10 } }, items: [] } } })
  assert.equal(c.style, DESIGN_BASE + 1); assert.equal(c.custom?.[DESIGN_BASE + 1]?.o.holder.dx, 10)
  assert.equal(cleanChoice({ style: 150 }).style, null)
})
test('pictures off: covers made before are drawn without a picture background, emojis or sticker', { skip: COVER_PICTURES && 'pictures on covers are on' }, () => {
  const d = { name: 'x', idea: '', words: 'main', place: 'bottom', font: 'heavy', text: '#ffffff', key: '#ffd60a', accent: '#e8121d', holder: 'none', people: [], outline: null, chip: 'none',
    emojis: ['laugh'], sticker: true, back: { kind: 'photo', url: 'https://x/y.jpg', colors: ['#111111', '#222222'], dark: .3 } } as Design
  assert.deepEqual(asDrawn(d).back, { kind: 'color', colors: ['#111111', '#222222'], dark: .3 }); assert.deepEqual(asDrawn(d).emojis, []); assert.equal(asDrawn(d).sticker, false)
  for (const kind of ['frame', 'blur'] as const) assert.equal(asDrawn({ ...d, back: { ...d.back, kind } }).back.kind, 'color')
  assert.equal(asDrawn({ ...d, back: { ...d.back, kind: 'rays' } }).back.kind, 'rays')
})
test('a painted cover: its title is its own, typed over row by row, and it is drawn as painted', async () => {
  const { fieldsOf, designOf } = await import('./types'), { colorsOf, contrast, edgeOf, wordOn } = await import('./design')
  const rows = [{ words: [{ t: 'LOAN APP', c: '#ffffff' }, { t: '❌', c: '#ff0000' }], size: 'big', font: 'Anton' }, { words: [{ t: 'as a person', c: '#ffd60a' }], size: 'mid', font: 'Poppins' }] as const
  const d = { name: 'x', idea: '', words: 'main', place: 'top', font: 'heavy', text: '#ffffff', key: '#ffd60a', accent: '#e8121d', holder: 'none', people: [], outline: null, chip: 'none', sticker: false, back: { kind: 'color', colors: ['#111111', '#222222'], dark: 0 },
    paint: { url: 'u', rows, holder: 'none', holderColor: '#e8121d', edge: '#000000', tilt: 4, zone: { cx: 50, cy: 20, w: 84, h: 20 }, surface: null, who: ['p0'], idea: '' } } as unknown as Design
  const p = { ...plan, designs: [d, d] }
  assert.deepEqual(fieldsOf(p, DESIGN_BASE + 1), ['t1r0', 't1r1'])
  const c = cleanChoice({ style: DESIGN_BASE + 1, texts: { t1r0: 'NEW APP', t99r0: 'x' }, custom: { [DESIGN_BASE + 1]: { o: { t1r0: { r: 0 } }, items: [] } } }), t = textsOf(p, c, null)
  assert.deepEqual(c.texts, { t1r0: 'NEW APP' }); assert.equal(c.custom![DESIGN_BASE + 1].o.t1r0.r, 0)
  assert.deepEqual([t.t0r0, t.t1r0, t.t1r1], ['LOAN APP ❌', 'NEW APP', 'as a person'])
  assert.ok(asDrawn(designOf(p, DESIGN_BASE)!).paint)
  assert.deepEqual(colorsOf(d.paint!.rows[0], 'APP ❌ now').map(w => w.c), ['#ffffff', '#ff0000', '#ff0000'])
  assert.ok(contrast('#ffffff', '#000000') > 20)
  assert.equal(wordOn('#ff0055', '#ff0050'), '#ffffff'); assert.equal(wordOn('#ffffff', '#fff6e0'), '#0b0b0b'); assert.equal(wordOn('#ff0055', null), '#ff0055'); assert.equal(wordOn('#ffd60a', '#d3121c'), '#ffd60a')
  assert.equal(edgeOf('#111111', '#000000', '#ffffff'), null); assert.equal(edgeOf('#111111', '#000000', null), '#ffffff'); assert.equal(edgeOf('#ffffff', '#ffe0e0', null), '#0b0b0b')
})

test('a set of covers is known by its folder, from its first cover when no photo is there yet (spec 014)', async () => {
  const { coverSet } = await import('./types')
  const real = { paint: { key: 'thumbs/c1/job7/real-solo-ab.jpg' } }
  assert.equal(coverSet([], [real]), 'job7')
  assert.equal(coverSet([{ key: 'thumbs/c1/job7/p0.webp' }], [real]), 'job7')
  assert.equal(coverSet(null, []), '')
  assert.equal(coverSet([{ key: 'thumbs/c1/job8/p0.webp' }], undefined), 'job8')
})
