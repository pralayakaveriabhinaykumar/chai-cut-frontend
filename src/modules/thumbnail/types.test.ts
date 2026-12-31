import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { rowsList, wrapRow } from './pen'
import { cleanChoice, DESIGN_BASE, STICKERS, styleOrder, textsOf, type Design, type ThumbPlan } from './types'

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

test('drawn designs made before are not shown (2026-12-24); a design id is kept as a choice, with its changes', async () => {
  const { fieldsOf, styleName } = await import('./types')
  const d = { name: 'Stage reveal', idea: '', words: 'question', place: 'bottom', font: 'heavy', text: '#ffffff', key: '#ffd60a', accent: '#e8121d', holder: 'banner',
    back: { kind: 'blur', colors: ['#000000', '#111111'], dark: 0 }, people: [], outline: null, chip: 'label', sticker: false } as const
  const plan = { tone: 'warning', text: { top: 'a', key: 'b', bottom: 'c' }, question: null, number: null, topic: '', label: '', strip: '', stickers: [], designs: [d, d] } as unknown as ThumbPlan
  assert.deepEqual(styleOrder(plan), [])
  assert.equal(styleName(plan, DESIGN_BASE + 1), 'Stage reveal'); assert.deepEqual(fieldsOf(plan, DESIGN_BASE), ['label', 'qTop', 'qKey', 'qBottom'])
  const c = cleanChoice({ style: DESIGN_BASE + 1, custom: { [DESIGN_BASE + 1]: { o: { holder: { dx: 10 } }, items: [] } } })
  assert.equal(c.style, DESIGN_BASE + 1); assert.equal(c.custom?.[DESIGN_BASE + 1]?.o.holder.dx, 10)
  assert.equal(cleanChoice({ style: 150 }).style, null)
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
  assert.ok(designOf(p, DESIGN_BASE)!.paint); assert.deepEqual(styleOrder(p), [DESIGN_BASE, DESIGN_BASE + 1])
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

test('20 covers a press: up to 24 are shown, each a choice with its own title fields', async () => {
  const { MAX_DESIGNS, fieldsOf } = await import('./types')
  assert.equal(MAX_DESIGNS, 32)
  const d = { name: 'Close-up', paint: { url: 'u', rows: [{ words: [{ t: 'A', c: '#ffffff' }], size: 'big', font: 'Anton' }], holder: 'none', holderColor: '#d3121c', edge: '#000000', tilt: 0, zone: { cx: 50, cy: 20, w: 88, h: 20 }, surface: null, who: ['p0'], idea: '', shade: true } } as unknown as Design
  const p = { ...plan, designs: Array.from({ length: 22 }, () => d), coming: 22 }
  assert.equal(styleOrder(p).length, 22)
  assert.deepEqual(fieldsOf(p, DESIGN_BASE + 21), ['t21r0'])
  const c = cleanChoice({ style: DESIGN_BASE + 21, texts: { t21r0: 'mine' } })
  assert.equal(c.style, DESIGN_BASE + 21); assert.equal(c.texts.t21r0, 'mine')
})

test('phase 2: a checklist cover\'s things are lines after its title, each typed over and kept', async () => {
  const { fieldsOf, allRows, MAX_ROWS } = await import('./types')
  const row = (t: string) => ({ words: [{ t, c: '#ffffff' }], size: 'mid' as const, font: 'Anton' })
  const d = { name: 'Checklist', paint: { url: 'u', rows: [row('3 MISTAKES')], holder: 'none', holderColor: '#000000', edge: '#000000', tilt: 0, zone: { cx: 50, cy: 21, w: 88, h: 14 }, surface: null, who: [], idea: '',
    blocks: [{ zone: { cx: 50, cy: 51, w: 74, h: 34 }, rows: [row('❌ no hook'), row('❌ long intro'), row('✅ clear title')] }] } } as unknown as Design
  const p = { ...plan, designs: [d] }
  assert.equal(allRows(d.paint!).length, 4)
  assert.deepEqual(fieldsOf(p, DESIGN_BASE), ['t0r0', 't0r1', 't0r2', 't0r3'])
  assert.equal(textsOf(p, null, null).t0r3, '✅ clear title')
  assert.equal(cleanChoice({ style: DESIGN_BASE, texts: { t0r3: 'mine' } }).texts.t0r3, 'mine')
  assert.ok(MAX_ROWS >= 8)
})

test('covers v2: five is the ceiling; an older set still shows whole; a set none of which passed says so', async () => {
  const { noCovers, notRemade } = await import('../../components/thumbnail/shared')
  const d = { name: 'The question', paint: { rows: [] } } as unknown as Design
  const p = { ...plan, designs: Array.from({ length: 9 }, () => d) }
  assert.equal(styleOrder({ ...p, v2: { made: 9, rebuilt: 0, dropped: 0, shown: 9 } }).length, 5)
  assert.equal(styleOrder(p).length, 9)
  const t = (note?: ThumbPlan['note']) => ({ plan: { ...plan, designs: [], note } }) as unknown as Parameters<typeof noCovers>[0]
  assert.match(noCovers(t('none_passed')), /good enough/); assert.doesNotMatch(noCovers(t()), /good enough/)
  assert.match(noCovers(t('too_long')), /too long/); assert.match(notRemade(t('too_long')), /too long.*as they were/)
  assert.match(notRemade(t('none_passed')), /good enough.*as they were/); assert.match(notRemade(t()), /as they were/)
})

test('a Telugu line typed over in English takes the English font, not the plain English letters of the Telugu one', async () => {
  const { rowFont } = await import('./fonts')
  assert.equal(rowFont('Ramabhadra', 'సుప్రీంకోర్టు', 'NEW WORDS'), undefined)
  assert.equal(rowFont('Ramabhadra', 'సుప్రీంకోర్టు', 'కొత్త words'), 'Ramabhadra')
  assert.equal(rowFont('Bebas Neue', 'OLD', 'NEW'), 'Bebas Neue')
})

test('fewer than three covers: the user is told so in plain words, once the set is whole', async () => {
  const { fewCovers } = await import('../../components/thumbnail/shared')
  const d = { name: 'The question', paint: { rows: [] } } as unknown as Design
  const t = (n: number, note?: ThumbPlan['note'], more = false) => ({ more, plan: { ...plan, designs: Array.from({ length: n }, () => d), note } }) as unknown as Parameters<typeof fewCovers>[0]
  assert.match(fewCovers(t(1, 'few'))!, /^Only 1 cover .*Make again/); assert.match(fewCovers(t(2, 'few'))!, /^Only 2 covers /)
  assert.equal(fewCovers(t(2, 'few', true)), null); assert.equal(fewCovers(t(4)), null)
})

test('a graphic cover: the words behind the person are drawn before them, the others after, each turned and labelled as it is told', async () => {
  const { drawDesign } = await import('./design'), { Pen } = await import('./pen'), { fontOf } = await import('./fonts')
  const row = (t: string, font = 'Anek Telugu Narrow') => ({ words: [{ t, c: '#ffffff' }], size: 'big' as const, font }), zone = { cx: 50, cy: 21, w: 80, h: 10 }
  const paint = { url: 'u', plain: true, align: 'center', rows: [row('కార్తికేయ')], zone, lines: { behind: true, turn: -3 }, holder: 'none', holderColor: '#000000', edge: '#000000', tilt: 0, surface: null, who: [], idea: '', front: { url: 'f', x: 0, y: 10, w: 100, h: 60 },
    blocks: [{ zone: { ...zone, cy: 70 }, rows: [row('తెలియదు')], turn: 4, box: '#e0261c', drop: '#111111' }] }
  const did: string[] = [], c = new Proxy({} as Record<string, unknown>, { get: (t, k) => k in t ? t[k as string] : (...a: unknown[]) => { if (k === 'fillText' || k === 'drawImage') did.push(String(k === 'fillText' ? a[0] : a[0])); if (k === 'rotate') did.push(`turn ${Math.round(Number(a[0]) * 180 / Math.PI)}`); if (k === 'fillRect') did.push(`rect ${String(t.fillStyle)}`); return k === 'measureText' ? { width: 100, actualBoundingBoxAscent: 70, actualBoundingBoxDescent: 10 } : undefined }, set: (t, k, v) => { t[k as string] = v; return true } })
  const d = { name: 'Torn', back: { colors: ['#000000', '#000000'] }, paint } as unknown as Design
  const pen = new Pen(c as never, 1, { texts: textsOf({ ...plan, designs: [d] }, null, null), stickers: new Map() } as never)
  drawDesign(pen, { d, people: [], bg: null, frame: 'PICTURE' as never, front: 'PERSON' as never }, 0); pen.finish()
  assert.deepEqual(did.filter(x => !x.startsWith('rect #0')), ['PICTURE', 'turn -3', 'కార్తికేయ', 'PERSON', 'turn 4', 'rect #111111', 'rect #e0261c', 'turn 4', 'తెలియదు'])
  assert.match(fontOf('తెలియదు', 'heavy', 80, 'Anek Telugu Narrow'), /^800 condensed 80px "Anek Telugu", /)
  assert.match(fontOf('BODY', 'heavy', 80, 'Archivo Heavy'), /^900 condensed 80px "Archivo", /)
  assert.match(fontOf('rare', 'heavy', 80, 'Instrument Serif Italic'), /^italic 400 80px "Instrument Serif", /)
  // (a line fitted by the maker stays one line however many letters it has; a longer one typed over it is broken)
  const long = 'ప్యూరిఫికేషన్ లేకుండా ఆ వాటర్', wide = { ...d, paint: { ...paint, rows: [row(long)], blocks: [] } } as unknown as Design, heights = (t0r0: string) => {
    const ys = new Set<number>(), cc = new Proxy(c, { get: (t, k) => k === 'fillText' ? (_: string, __: number, y: number) => { ys.add(Math.round(y)) } : (t as never)[k] })
    const p = new Pen(cc as never, 1, { texts: { ...textsOf({ ...plan, designs: [wide] }, null, null), t0r0 }, stickers: new Map() } as never)
    drawDesign(p, { d: wide, people: [], bg: null, frame: 'PICTURE' as never, front: null } as never, 0); p.finish()
    return ys.size
  }
  assert.equal(heights(long), 1); assert.ok(heights(`${long} ${long}`) > 1)
})
