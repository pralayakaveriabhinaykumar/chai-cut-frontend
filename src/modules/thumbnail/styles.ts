import { H, inkOn, light, roundRect, rowsList, rowsOf, W, wrapRow, type Box, type Line, type Pen, type RowSet, type Stops } from './pen'
import type { TextField, Texts } from './types'

// ── The 20 covers (names and text fields: types.ts STYLES) ────────────────────
// The looks the user and Raj approved from D:\shortcut\thumbnail-samples (2026-12-07). Background goes through p's
// own calls or p.deco; a thing the user can move through p.text, p.person, p.sticker… or p.el (pen.ts).

const YELLOW: Stops = [[0, '#fff6a0'], [.5, '#ffd21a'], [1, '#ff9d00']]
const RED: Stops = [[0, '#ff8474'], [.5, '#f01c1c'], [1, '#c00000']]
const GOLD: Stops = [[0, '#fff5d6'], [.46, '#f3c468'], [.54, '#b8721f'], [1, '#ffe09a']]
const LOW: Box = { x: 75, y: 1010, w: 930, h: 655 }
const one = (t: Texts, id: TextField): RowSet => ({ rows: t[id].trim() ? [t[id].trim()] : [], key: 0, ids: [id] })
/** In two rows: the first line, then the big word with the last line beside it */
function two(t: Texts): RowSet {
  const all = (['top', 'key', 'bottom'] as const).filter(id => t[id].trim())
  return all.length === 3 ? { rows: [t.top.trim(), `${t.key.trim()} ${t.bottom.trim()}`], key: 1, ids: ['top', 'key'] } : { rows: all.map(id => t[id].trim()), key: all.includes('key') ? all.indexOf('key') : all.length - 1, ids: all }
}
/** Where the head starts over the word behind it; a framed picture (nobody in the clip) goes below the word */
const under = (p: Pen, r: Line, y: number) => (p.o.photo?.scene ? r.y1 + 40 : y)
/** Numbers that look random but are the same every time (the card and the download match) */
const random = (n: number) => () => (n = (n * 9301 + 49297) % 233280) / 233280

export const COVERS: Record<number, (p: Pen) => void> = {
  1(p) {
    p.fill(p.rad(540, 620, 1300, [[0, '#e3202c'], [.5, '#7c0710'], [1, '#1c0003']])); p.rays(540, 620, '#ffffff17')
    p.person(500, 300, 500, { outline: '#fff' }); p.shade(930, 1600)
    p.object(890, 470, 212, { arrow: [985, 905, 60] })
    p.text(p.lay(rowsList(p.o.texts), LOW), { stroke: 34, depth: 15, color: YELLOW, keyColor: RED }); p.logo()
  },
  2(p) {
    p.fill('#e8121d')
    p.deco(c => {
      c.fillStyle = '#a50a12'; c.beginPath(); c.moveTo(800, 0); c.lineTo(W, 0); c.lineTo(W, H); c.lineTo(330, H); c.fill()
      c.fillStyle = '#150002'; c.beginPath(); c.moveTo(860, 0); c.lineTo(W, 0); c.lineTo(W, H); c.lineTo(390, H); c.fill()
    })
    p.person(440, 300, 500, { outline: '#fff' }); p.shade(930, 1600)
    p.object(885, 490, 205, { ring: '#ffd60a', arrow: [990, 930, 60] })
    p.text(p.lay(rowsList(p.o.texts), LOW, { pad: 34 }), { stroke: 30, depth: 9, color: '#fff', box: '#ffd60a', keyColor: '#000' }); p.logo()
  },
  3(p) {
    p.fill('#ffd60a'); p.deco(c => { c.fillStyle = '#ffb800'; c.beginPath(); c.arc(540, 720, 560, 0, 7); c.fill() })
    p.person(560, 290, 560, { outline: '#fff', cut: 1180 }); p.fill('#111', 0, 1120, W, 800)
    p.object(185, 560, 218, { rot: -.3, white: true, ring: '#e8121d', edge: null, arrow: null })
    if (p.o.sticker) p.arrow(130, 985, 165, 735, -50, '#e8121d', 26, { edge: '#fff' })
    p.text(p.lay(rowsList(p.o.texts), { x: 75, y: 1165, w: 930, h: 505 }, { f: 'round', pad: 26, gap: 14, px: 250, keyPx: 330 }), { color: '#fff', box: '#e8121d', keyColor: '#fff', flat: true }); p.logo(true)
  },
  4(p) {
    p.fill(p.lin(0, 0, 0, H, [[0, '#1246ff'], [.6, '#0a1f9c'], [1, '#050b3a']]))
    const [r] = p.text(p.lay(one(p.o.texts, 'key'), { x: 30, y: 250, w: 1020, h: 430 }, { keyPx: 520, v: 'top' }), { color: '#d6f23a' })
    // The head just over the word's lower part: it stays readable
    p.person(540, r ? under(p, r, Math.min(520, r.y0 + (r.y1 - r.y0) * .76)) : 400, 540, { tone: { c: 1.1, s: 1.1 } }); p.shade(1150, 1640, '4,8,44')
    const { top, bottom } = p.o.texts
    p.text(p.lay(rowsOf([['top', top], ['bottom', bottom]], 'bottom'), { x: 75, y: 1270, w: 930, h: 395 }, { keyPx: 260 }), { color: '#fff', keyColor: '#d6f23a', stroke: 22, strokeColor: '#050b3a' })
    p.object(915, 1060, 188, { rot: .4, white: true, ring: '#ff2d2d', arrow: [985, 700, -40] })
  },
  5(p) {
    p.backdrop(.45); p.person(540, 180, 1040, { floor: 1500 }); p.shade(1120, 1620)
    p.face = null
    // (the whole phrase: the big word alone can say the opposite, "STOP" out of "never stop your medicines")
    p.text(p.lay(rowsList(p.o.texts), { x: 60, y: 1240, w: 960, h: 425 }, { px: 110, keyPx: 330, gap: 34 }), { stroke: 30, depth: 12, color: '#fff', keyColor: YELLOW })
    p.object(950, 1130, 150, { rot: .4, white: true, arrow: null })
  },
  6(p) {
    p.backdrop(); p.person(540, 300, 500); p.shade(900, 1600)
    p.text(p.lay(rowsList(p.o.texts), LOW, { f: 'sans', gap: 54 }), { color: '#fff', shadow: ['rgba(0,0,0,.85)', 30, 6], line: '#ff2a2a' })
    const s = p.o.sticker
    if (s) p.el('sticker', 'sticker', { x: 810, y: 380, w: 180, h: 180 }, () => { p.save(() => { p.shadow('rgba(0,0,0,.45)', 30, 10); p.round(810, 380, 180, 180, 44, '#fff') }); p.sticker(s, 900, 470, 128, -.1) })
    p.logo()
  },
  7(p) {
    p.fill('#f4f0e8'); p.deco(c => { c.fillStyle = '#bfe3d0'; c.beginPath(); c.arc(540, 640, 370, 0, 7); c.fill() })
    p.person(540, 330, 390, { span: [170, 910], floor: 1010, clip: x => { x.arc(540, 640, 370, 0, Math.PI); x.lineTo(170, 0); x.lineTo(910, 0); x.closePath() } })
    p.text(p.lay(rowsList(p.o.texts), { x: 110, y: 1130, w: 860, h: 500 }, { f: 'sans', px: 150, keyPx: 230, v: 'top' }), { color: '#1c2420', mark: '#7fe0ad' })
    p.object(900, 960, 156, { ring: '#1c2420', ringW: 8, edge: null, arrow: [1000, 1215, 40], arrowW: 15 }); p.logo()
  },
  8(p) {
    const t = p.o.texts
    p.fill(p.lin(0, 0, 0, H, [[0, '#f2ddd0'], [1, '#c98f78']]))
    const [r] = p.text(p.lay(one(t, 'topic'), { x: 40, y: 250, w: 1000, h: 330 }, { keyPx: 440, f: 'serif', v: 'top' }), { color: '#b3122a' })
    p.person(600, r ? under(p, r, Math.min(490, r.y0 + (r.y1 - r.y0) * .72)) : 380, 470); p.shade(1180, 1700, '60,14,14', .95)
    const badge = wrapRow(t.label).flatMap(x => (x.includes(' ') ? x.split(' ') : [x])).slice(0, 3)
    p.text(p.lay(rowsList(t), { x: 70, y: 1240, w: badge.length ? 700 : 940, h: 425 }, { f: 'serif', left: true, gap: 30, px: 130, keyPx: 200 }), { color: '#fff', keyColor: '#ffd98a' })
    if (badge.length) p.el('label', 'text', { x: 744, y: 1244, w: 292, h: 292 }, c => {
      c.translate(890, 1390); c.rotate(.14); c.fillStyle = '#ffd24a'; c.beginPath()
      for (let i = 0; i < 48; i++) { const q = i % 2 ? 128 : 146, a = i / 48 * 2 * Math.PI; c.lineTo(q * Math.cos(a), q * Math.sin(a)) }
      c.fill(); p.text(p.lay({ rows: badge, key: -1, ids: badge.map(() => 'label') }, { x: -98, y: -80, w: 196, h: 160 }, { f: 'sans', px: 70, gap: 18, v: 'mid' }), { color: '#7a0d1e' })
    })
    p.object(150, 780, 200, { white: true, ring: null })
  },
  9(p) {
    const t = p.o.texts, acc = p.o.brand?.colors.find(c => light(c) > .45) ?? '#d6f23a'
    p.fill('#0d0f0a'); p.fill(p.rad(540, 1250, 760, [[0, '#39420f'], [1, '#39420f00']]))
    p.el('quote', 'shape', { x: 60, y: 240, w: 280, h: 190 }, c => { c.font = '400 620px Anton'; c.fillStyle = acc; c.fillText('“', 60, 790) })
    p.text(p.lay(two(t), { x: 90, y: 480, w: 900, h: 330 }, { f: 'sans', px: 150, keyPx: 190, gap: 62, pad: 20 }), { color: '#fff', keyColor: inkOn(acc), box: acc, flat: true })
    p.person(540, 900, 430, { floor: 1700 }); p.shade(1340, 1800, '13,15,10')
    if (t.name.trim()) { p.el('name', 'text', { x: 230, y: 1510, w: 620, h: 130 }, () => { p.round(230, 1510, 620, 130, 65, '#fff'); p.label('name', { x: 350, y: 1525, w: 460, h: 100 }, '#0d0f0a', 'sans', 80) }); p.sticker('mic', 270, 1560, 200, -.2) } else p.sticker('mic', 190, 1530, 230, -.2)
    if (p.o.sticker) p.arrow(960, 1180, 875, 880, 90, acc, 24, { edge: null })
    p.logo(true)
  },
  10(p) {
    const [a, b] = p.o.brand?.colors ?? [], main = a ?? '#d6f23a', dark = '#0d0f0a', second = b && b !== a ? b : inkOn(main) === dark ? '#243018' : '#e9ece2'
    p.fill(main)
    p.deco(c => { c.translate(540, 690); c.rotate(-.04); p.round(-400, -420, 800, 860, 60, dark) })
    p.round(140, 270, 800, 860, 60, second)
    p.person(540, 350, 460, { span: [140, 940], cut: 1130, clip: c => roundRect(c, 140, 200, 800, 930, 60) })
    p.round(60, 1060, 960, 610, 50, dark)
    const box = light(main) < .12 ? '#ffffff' : main
    p.text(p.lay(rowsList(p.o.texts), { x: 110, y: 1110, w: 860, h: 510 }, { f: 'round', pad: 30 }), { color: '#fff', keyColor: inkOn(box), box, flat: true })
    p.object(880, 900, 190, { white: true, ring: box, arrow: null })
    if (p.o.sticker) p.arrow(1000, 540, 935, 750, -50, dark, 28, { edge: '#fff' })
    p.logo(false, 300)
  },
  11(p) {
    p.fill(p.rad(540, 600, 1300, [[0, '#23808c'], [.5, '#0b3a47'], [1, '#03141c']]))
    p.person(540, 300, 500, { tone: { c: 1.12, s: .9, sepia: .16 }, glow: '#ff9a3c' })
    p.fill(p.rad(540, 1480, 720, [[0, '#ff7a1ac0'], [1, '#ff7a1a00']])); p.shade(1000, 1640, '12,4,0')
    p.object(890, 480, 195, { glow: '#ff9a3c', ring: '#f3c468', ringW: 11, edge: '#2a0f00', arrow: [985, 880, 60], arrowW: 22 })
    p.text(p.lay(rowsList(p.o.texts), LOW), { stroke: 22, depth: 12, strokeColor: '#2a0f00', color: GOLD })
  },
  12(p) {
    p.fill(p.rad(540, 600, 1250, [[0, '#8b8b8b'], [.6, '#2e2e2e'], [1, '#080808']]))
    p.person(540, 300, 500, { tone: { s: 0, c: 1.35, b: 1.05 } }); p.shade(940, 1600)
    p.object(890, 480, 210, { ringW: 13, arrow: [985, 905, 60] })
    p.text(p.lay(rowsList(p.o.texts), LOW, { f: 'sans' }), { color: '#fff', keyColor: '#ff2626', stroke: 20 }); p.logo()
  },
  13(p) {
    p.fill(p.rad(700, 560, 1000, [[0, '#17324a'], [.6, '#07111b'], [1, '#010204']]))
    p.person(540, 300, 600, {
      tone: { c: 1.18, b: 1.02, s: .6 },
      paint(L) { const g = L.createLinearGradient(300, 0, 860, 60); for (const [a, v] of [[0, '#000205'], [.22, '#000205c8'], [.4, '#00020570'], [.6, '#00020520'], [1, '#00020500']] as Stops) g.addColorStop(a, v); L.fillStyle = g; L.fillRect(0, 0, W, H) },
    })
    p.shade(1000, 1620)
    if (p.o.sticker) { p.sticker('question', 170, 520, 240, -.15, { glow: '#ff1c1c' }); p.arrow(150, 960, 175, 700, -50, '#e21b1b') }
    p.text(p.lay(rowsList(p.o.texts), { ...LOW, y: 1060, h: 605 }, { gap: 54 }), { color: '#e9eef2', keyColor: '#ff2b2b', shadow: ['#000', 30, 8], line: '#ff2b2b' })
  },
  14(p) {
    const rnd = random(3), edge: Array<[number, number]> = []
    p.fill('#cfc7b8'); p.backdrop(.95, 1250); p.person(540, 290, 580, { tone: { c: 1.15, s: .75 } })
    for (let x = 0; x <= W; x += 18) edge.push([x, 1090 + 60 * Math.sin(x / 190) + rnd() * 30])
    const torn = (dy: number, v: string) => p.deco(c => { p.shadow('rgba(0,0,0,.5)', 24, -6); c.beginPath(); c.moveTo(0, H); edge.forEach(q => c.lineTo(q[0], q[1] + dy)); c.lineTo(W, H); c.fillStyle = v; c.fill() })
    torn(0, '#fff'); torn(26, '#efe8da')
    const k = p.text(p.lay(rowsList(p.o.texts), { x: 130, y: 1200, w: 820, h: 465 }, { f: 'serif', gap: 44, px: 240, keyPx: 300 }), { color: '#17130d', keyColor: '#c10f1f' }).find(r => r.key)
    if (k) p.ring(540, (k.y0 + k.y1) / 2, Math.min(505, k.w / 2 + 60), (k.y1 - k.y0) / 2 + 30, '#e8121d', 10, { edge: null, rot: -.03 })
    p.object(900, 960, 200, { rot: .2, white: true, ring: null })
  },
  15(p) {
    const t = p.o.texts
    p.backdrop(.75); p.person(560, 290, 600); p.shade(1000, 1500)
    if (t.label.trim()) {
      p.el('label', 'text', { x: 60, y: 1120, w: 680, h: 130 }, () => {
        p.save(() => { p.shadow('rgba(0,0,0,.6)', 24, 8); p.fill('#d90f1c', 60, 1120, 680, 130) })
        p.label('label', { x: 200, y: 1135, w: 510, h: 100 }, '#fff', 'sans', 96)
      })
      p.sticker('police', 125, 1110, 170, -.1)
    }
    p.el('panel', 'shape', { x: 60, y: 1250, w: 960, h: 300 }, () => p.fill('#fff', 60, 1250, 960, 300))
    p.text(p.lay(two(t), { x: 90, y: 1272, w: 900, h: 256 }, { f: 'sans', gap: 26, v: 'mid' }), { color: '#111', keyColor: '#d90f1c' })
    if (t.strip.trim()) p.el('strip', 'text', { x: 60, y: 1550, w: 960, h: 90 }, () => { p.fill('#ffd60a', 60, 1550, 960, 90); p.label('strip', { x: 90, y: 1562, w: 900, h: 66 }, '#111', 'sans', 60) })
    p.object(180, 600, 190, { rot: -.3, white: true, arrow: [150, 1000, -50] }); p.logo(true)
  },
  16(p) {
    const t = p.o.texts
    p.fill(p.lin(0, 0, W, H, [[0, '#ff7a00'], [.55, '#e0301e'], [1, '#5a0717']])); p.rays(720, 900, '#ffffff12')
    p.person(720, p.o.photo?.scene ? 760 : 700, 430, { outline: '#fff' }); p.shade(1150, 1680, '40,2,10')
    const R = p.text(p.lay(rowsOf([['n', t.n]], 'n'), { x: 75, y: 285, w: 610, h: 370 }, { keyPx: 520, px: 520, v: 'mid' }), { stroke: 36, depth: 18, color: YELLOW })
    if (R.length === 1) { const [r] = R; p.ring(r.x + r.w / 2, (r.y0 + r.y1) / 2, Math.min(350, r.w / 2 + 60), Math.max(150, (r.y1 - r.y0) / 2 + 60), '#fff', 15) }
    if (p.o.sticker && !p.o.photo?.scene) p.arrow(190, 1080, 270, 790, -60, '#fff')
    p.text(p.lay(rowsOf([['nTop', t.nTop], ['nBottom', t.nBottom]], 'nBottom'), { x: 75, y: 1250, w: 930, h: 415 }), { stroke: 30, depth: 12, color: '#fff', keyColor: YELLOW })
    p.object(900, 470, 205, { rot: .3, white: true, ring: null })
  },
  17(p) {
    const t = p.o.texts, asks = /\?/.test(t.qTop + t.qKey + t.qBottom)
    p.fill(p.rad(540, 900, 1250, [[0, '#8a3dff'], [.6, '#4312a8'], [1, '#17044d']]))
    p.text(p.lay(rowsList({ top: t.qTop, key: t.qKey, bottom: t.qBottom }, ['qTop', 'qKey', 'qBottom']), { x: 75, y: 265, w: 930, h: 580 }, { f: 'round', pad: 30, v: 'top', gap: 34 }), { color: '#fff', box: '#ffd60a', keyColor: '#2a0a78', stroke: 20, strokeColor: '#2a0a78' })
    p.person(540, 930, 440, { outline: '#fff', floor: 1750 }); p.shade(1560, 1950, '23,4,77')
    if (asks && p.o.sticker) { p.sticker('question', 165, 1080, 260, -.2); p.sticker('question', 925, 1060, 215, .2) }
    p.object(880, 1440, 203, { white: true, ring: '#ffd60a' })
    if (p.o.sticker) p.sticker('point-right', 600, 1520, 200, -.1, { white: true })
  },
  18(p) {
    p.fill(p.rad(540, 640, 1300, [[0, '#4b1390'], [.5, '#1a0440'], [1, '#0a0118']]))
    p.deco(c => {
      c.strokeStyle = '#ff2bd626'; c.lineWidth = 2
      for (let i = 0; i < H; i += 90) { c.beginPath(); c.moveTo(0, i); c.lineTo(W, i); c.moveTo(i, 0); c.lineTo(i, H); c.stroke() }
      c.strokeStyle = '#ff3cc8'; c.lineWidth = 14; for (const b of [60, 20]) { p.shadow('#ff1fb4', b); c.beginPath(); c.arc(540, 620, 400, 0, 7); c.stroke() }
    })
    p.person(540, 320, 480, { glow: '#1fd6ff' }); p.shade(960, 1620, '10,1,24')
    p.object(930, 400, 166, { glow: '#1fd6ff', ring: '#8ff3ff', ringW: 8, edge: null, arrow: [1000, 800, 50], arrowW: 20 })
    p.text(p.lay(rowsList(p.o.texts), LOW), { color: '#fff', neon: ['#0bb6e8', '#ff1fb4'] })
  },
  19(p) {
    p.fill('#19b5ff')
    p.deco(c => {
      c.fillStyle = '#0a7fd6'
      for (let y = 0; y < H; y += 46) for (let x = (y / 46 % 2) * 23; x < W; x += 46) { c.beginPath(); c.arc(x, y, 4 + 12 * y / H, 0, 7); c.fill() }
      c.beginPath()
      for (let i = 0; i < 32; i++) { const a = i / 16 * Math.PI, k = i % 2 ? 450 : 640 * (i % 4 ? .88 : 1); c.lineTo(540 + k * Math.cos(a), 1300 + k * Math.sin(a)) }
      c.closePath(); c.fillStyle = '#ffe01a'; c.fill(); c.lineWidth = 14; c.strokeStyle = '#000'; c.stroke()
    })
    p.el('bubble', 'shape', { x: 46, y: 221, w: 988, h: 753 }, c => {
      const bubble = () => { c.beginPath(); c.ellipse(540, 520, 480, 285, 0, 0, 7) }
      c.fillStyle = '#fff'; c.strokeStyle = '#000'; c.lineWidth = 28
      bubble(); c.stroke(); c.beginPath(); c.moveTo(600, 770); c.lineTo(640, 960); c.lineTo(760, 740); c.closePath(); c.stroke(); c.fill(); bubble(); c.fill()
    })
    p.text(p.lay(rowsList(p.o.texts), { x: 190, y: 310, w: 700, h: 420 }, { f: 'round', v: 'mid', gap: 24 }), { color: '#111', keyColor: '#ff2020' })
    p.person(500, 930, 470, { tone: { c: 1.3, s: 1.5, b: 1.05 }, outline: '#fff', r: 12, outline2: ['#000', 22], floor: H })
    if (p.o.sticker) { p.sticker('boom', 905, 1130, 270, .1, { white: true }); if (p.o.sticker !== 'boom') p.sticker(p.o.sticker, 905, 1130, 140, .1, {}, 'sticker'); p.sticker('point-down', 120, 1020, 180, .2, { white: true }) }
  },
  20(p) {
    const rnd = random(7), t = p.o.texts
    p.fill('#d9a066')
    p.deco(c => { c.fillStyle = '#c98d52'; for (let i = 0; i < 2600; i++) c.fillRect(rnd() * W, rnd() * H, 3 + rnd() * 5, 3 + rnd() * 5) })
    p.person(540, 290, 480, { outline: '#fff', cut: 1290 })
    const note = (id: TextField, x: number, y: number, w: number, h: number, a: number, v: string, px: number, ink = '#222') => {
      const rows = wrapRow(t[id])
      if (rows.length) p.el(id, 'text', { x: x - w / 2, y: y - h / 2 - 20, w, h: h + 20 }, c => {
        c.translate(x, y); c.rotate(a)
        p.save(() => { p.shadow('rgba(0,0,0,.45)', 26, 14); p.fill(v, -w / 2, -h / 2, w, h) })
        p.text(p.lay({ rows, key: -1, ids: rows.map(() => id) }, { x: -w / 2 + 35, y: -h / 2 + 48, w: w - 70, h: h - 78 }, { px, f: 'round', v: 'mid', gap: 16 }), { color: ink })
        p.sticker('pin', 0, -h / 2 + 2, 88)
      })
    }
    note('top', 390, 1130, 600, 230, -.05, '#fff27a', 170); note('key', 610, 1350, 700, 280, .03, '#ff9ec4', 280, '#b00020'); note('bottom', 420, 1555, 560, 220, -.03, '#a8f0c0', 190)
    p.object(905, 620, 194, { white: true, ring: '#b00020', ringW: 10, edge: null, arrow: [985, 1170, 50], arrowW: 22 })
  },
}
