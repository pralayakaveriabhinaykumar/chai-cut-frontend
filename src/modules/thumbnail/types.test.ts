import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { rowsList, wrapRow } from './pen'
import { asDrawn, cleanChoice, COVER_PICTURES, STICKERS, STYLES, styleOrder, textsOf, type Design, type ThumbPlan, type ThumbPhoto } from './types'

const plan: ThumbPlan = { tone: 'warning', text: { top: 'Never stop', key: 'medicines', bottom: 'early' }, question: null, number: null, topic: '', label: '', strip: '', stickers: ['pill'] }
const photo: ThumbPhoto = { url: '', bg: '', w: 900, h: 1500, scene: false, soft: false, head: { cx: 400, top: 100, chin: 500 }, touch: null }

test('every clip has all 20 styles, once each', () => {
  for (const p of [photo, { ...photo, soft: true }, undefined]) for (const q of [null, plan.text]) {
    const o = styleOrder({ ...plan, question: q }, p)
    assert.equal(o.length, 20); assert.equal(new Set(o).size, 20)
  }
  assert.equal(STYLES.length, 20)
})
test('Question and Big number come first only with a question or a number; Close-up never with a small face', () => {
  assert.ok(styleOrder(plan, photo).indexOf(17) > 16 && styleOrder(plan, photo).indexOf(16) > 16)
  assert.ok(styleOrder({ ...plan, question: plan.text, number: { n: '5', top: '', bottom: 'x' } }, photo).slice(0, 6).includes(17))
  assert.ok(styleOrder({ ...plan, tone: 'shock' }, { ...photo, soft: true }).indexOf(5) > 16)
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
test('every sticker has its picture', () => { for (const s of [...STICKERS, 'question', 'pin', 'point-right', 'point-down']) assert.ok(existsSync(`public/thumbnail/stickers/${s}.webp`), s) })
test('a title line own look is kept; anything else is dropped', () => {
  const look = { color: '#ff0000', color2: '#ffd60a', font: 'serif', caps: 'lower', outline: null, outlineW: 24, shadow: 'glow', shadowColor: '#00ff00', bg: '#000000', alpha: .5, s: 1.4, r: .2, dx: 30 }
  const kept = cleanChoice({ style: 1, custom: { 1: { o: { key: look, top: { font: 'comic', caps: 'shout', outline: 'red', outlineW: 999, shadow: 'fire', alpha: 7, bg: 'url(x)' } }, items: [] } } }).custom![1].o
  assert.deepEqual(kept.key, look)
  assert.deepEqual(kept.top, { outlineW: 60, alpha: 1 })
})
test('a line set in a font of the list keeps it; a font not on it is dropped', () => {
  const o = cleanChoice({ style: 1, custom: { 1: { o: { key: { font: 'Ramabhadra' }, top: { font: 'Bebas Neue' }, bottom: { font: 'Comic Sans MS' } }, items: [] } } }).custom![1].o
  assert.equal(o.key.font, 'Ramabhadra'); assert.equal(o.top.font, 'Bebas Neue'); assert.equal(o.bottom.font, undefined)
})

test('the AI designs come first, then the 20 styles; a design id is kept as a choice, with its changes', async () => {
  const { DESIGN_BASE, fieldsOf, firstOf, styleName } = await import('./types')
  const d = { name: 'Stage reveal', idea: '', words: 'question', place: 'bottom', font: 'heavy', text: '#ffffff', key: '#ffd60a', accent: '#e8121d', holder: 'banner',
    back: { kind: 'blur', colors: ['#000000', '#111111'], dark: 0 }, people: [], outline: null, chip: 'label', sticker: false } as const
  const plan = { tone: 'warning', text: { top: 'a', key: 'b', bottom: 'c' }, question: null, number: null, topic: '', label: '', strip: '', stickers: [], designs: [d, d] } as unknown as ThumbPlan
  const order = styleOrder(plan, undefined)
  // (the 20 styles off while the designs are tested; a cover without designs still has them)
  assert.deepEqual(order, [DESIGN_BASE, DESIGN_BASE + 1]); assert.equal(styleOrder({ ...plan, designs: undefined }, undefined).length, 20)
  assert.equal(firstOf(plan), 2); assert.equal(styleName(plan, DESIGN_BASE + 1), 'Stage reveal'); assert.deepEqual(fieldsOf(plan, DESIGN_BASE), ['label', 'qTop', 'qKey', 'qBottom'])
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
