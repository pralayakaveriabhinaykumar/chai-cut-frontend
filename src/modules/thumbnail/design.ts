import { fontOf, listFont, type Face } from './fonts'
import { H, inkOn, light, roundRect, rowsList, rowsOf, SAFE, W, wrapRow, type Box, type Ctx, type DesignLook, type Line, type Part, type Pen, type RowSet } from './pen'
import { titleField, type Painted, type TitleField } from './types'

// ── The design engine: draws a cover the AI art director designed (types.ts Design) ──
// The AI only picks from lists (a background, where the people stand and how big, what the words sit on, colours); this
// draws any mix of them, keeping the words off the faces and inside Instagram's grid (pen.ts SAFE), and the words
// readable whatever colours were asked for. Everything on it is a thing the user can move, as on the 20 styles.

const HEAD = { big: 540, medium: 430, small: 340 } as const
const SIDE_X = { left: 320, center: 540, right: 760 } as const
/** Two colours far enough apart in lightness to read one on the other */
const far = (a: string, b: string) => Math.abs(light(a) - light(b)) > .4
const readable = (color: string, on: string) => (far(color, on) ? color : inkOn(on))
const rgba = (hex: string, a: number) => { const n = parseInt(hex.slice(1, 7), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})` }
/** Numbers that look random but are the same every time (the card and the download match) */
const random = (n: number) => () => (n = (n * 9301 + 49297) % 233280) / 233280

const soft = new Map<string, HTMLCanvasElement>()
/** A frame filling the cover; blurred (drawn small, then big: no ctx.filter on Safari) when people stand in front of it */
function frameOn(c: Ctx, img: HTMLImageElement, blur: boolean) {
  const fit = (w: number, h: number) => { const s = Math.max(w / img.naturalWidth, h / img.naturalHeight); return [(w - img.naturalWidth * s) / 2, (h - img.naturalHeight * s) / 2, img.naturalWidth * s, img.naturalHeight * s] as const }
  if (!blur) { c.drawImage(img, ...fit(W, H)); return }
  let small = soft.get(img.src)
  if (!small) {
    small = document.createElement('canvas'); small.width = 72; small.height = 128
    small.getContext('2d')!.drawImage(img, ...fit(72, 128))
    soft.set(img.src, small)
    if (soft.size > 8) { const [first] = soft; soft.delete(first[0]) }
  }
  c.drawImage(small, -50, -50, W + 100, H + 100)
}

/** The background: `hx`, `hy` the first person's face (rays, bursts and lights come from behind it) */
function back(p: Pen, L: DesignLook, hx: number, hy: number, top: boolean) {
  const { d } = L, [c0, c1] = d.back.colors, words = top ? 820 : 1090
  const blurred = () => p.deco(c => { c.fillStyle = '#20242a'; c.fillRect(0, 0, W, H); if (L.bg) c.drawImage(L.bg, -60, -60, W + 120, H + 120); c.fillStyle = rgba(c0, .16); c.fillRect(0, 0, W, H) })
  switch (d.back.kind) {
    case 'frame': if (L.frame) p.deco(c => frameOn(c, L.frame!, L.people.length > 0)); else blurred(); break
    // (a stock photo of what the clip is about, sharp: the place or thing it shows is the point; tinted to the design)
    case 'photo': if (L.frame) p.deco(c => { frameOn(c, L.frame!, false); c.fillStyle = rgba(c0, .2); c.fillRect(0, 0, W, H) }); else blurred(); break
    case 'color': p.fill(p.lin(0, 0, 0, H, [[0, c0], [1, c1]])); break
    case 'split':
      p.fill(c0)
      p.deco(c => {
        c.fillStyle = c1; c.beginPath(); c.moveTo(W * .7, 0); c.lineTo(W, 0); c.lineTo(W, H); c.lineTo(W * .28, H); c.fill()
        c.strokeStyle = '#ffffff'; c.lineWidth = 14; c.beginPath(); c.moveTo(W * .7, 0); c.lineTo(W * .28, H); c.stroke()
      })
      break
    case 'torn':
      p.fill(c0)
      p.deco(c => {
        const r = random(7), edge: Array<[number, number]> = []
        for (let x = -20; x <= W + 40; x += 36) edge.push([x, words - 60 + r() * 70])
        for (const [color, dy] of [['#ffffff', -16], [c1, 0]] as const) {
          c.fillStyle = color; c.beginPath(); c.moveTo(-20, H); edge.forEach(([x, y]) => c.lineTo(x, y + dy)); c.lineTo(W + 40, H); c.fill()
        }
      })
      break
    case 'rays': p.fill(p.rad(hx, hy, 1300, [[0, c0], [1, c1]])); p.rays(hx, hy, '#ffffff1f', 28); break
    case 'halftone':
      p.fill(p.lin(0, 0, W, H, [[0, c0], [1, c1]]))
      p.deco(c => { c.fillStyle = 'rgba(255,255,255,.2)'; for (let y = 0; y < H; y += 40) for (let x = (y / 40) % 2 ? 20 : 0; x < W; x += 40) { const r = 3 + 11 * (x + y) / (W + H); c.beginPath(); c.arc(x, y, r, 0, 7); c.fill() } })
      break
    case 'burst':
      p.fill(c1)
      p.deco(c => {
        c.beginPath()
        for (let i = 0; i <= 32; i++) { const a = i / 32 * 2 * Math.PI, r = i % 2 ? 470 : 700; c[i ? 'lineTo' : 'moveTo'](hx + r * Math.cos(a), hy + r * Math.sin(a)) }
        c.closePath(); c.fillStyle = c0; c.fill(); c.strokeStyle = '#ffffff'; c.lineWidth = 14; c.stroke()
      })
      break
    case 'spotlight':
      p.fill('#07070b'); p.fill(p.rad(hx, hy + 160, 900, [[0, rgba(c0, .95)], [.5, rgba(c0, .3)], [1, 'rgba(0,0,0,0)']]))
      break
    case 'vs':
      p.fill(c0)
      p.deco(c => {
        c.fillStyle = c1; c.beginPath(); c.moveTo(W, 0)
        for (let y = 0, i = 0; y <= H; y += 120, i++) c.lineTo(540 + (i % 2 ? 60 : -60), y)
        c.lineTo(W, H); c.fill()
      })
      break
    default: blurred()
  }
  // (a photo darkened less: it is there to be seen, and the words get their own fade)
  const dark = d.back.kind === 'photo' || d.back.kind === 'frame' ? Math.min(d.back.dark, .3) : d.back.dark
  if (dark > 0) p.fill(`rgba(0,0,0,${dark})`)
}

/** The words' rows: the title, the question, or the number */
function rowsFor(p: Pen, L: DesignLook): RowSet {
  const t = p.o.texts
  if (L.d.words === 'question') return rowsList({ top: t.qTop, key: t.qKey, bottom: t.qBottom }, ['qTop', 'qKey', 'qBottom'])
  if (L.d.words === 'number') return rowsOf([['n', t.n], ['nTop', t.nTop], ['nBottom', t.nBottom]], 'n')
  return rowsList(t)
}
const around = (R: Line[]): Box => {
  const x = Math.min(...R.map(r => r.x)), y = Math.min(...R.map(r => r.y0))
  return { x, y, w: Math.max(...R.map(r => r.x + r.w)) - x, h: Math.max(...R.map(r => r.y1)) - y }
}
const grow = (b: Box, dx: number, dy: number): Box => ({ x: b.x - dx, y: b.y - dy, w: b.w + 2 * dx, h: b.h + 2 * dy })
/** A turned box drawn round its middle */
const turned = (c: Ctx, b: Box, rot: number, draw: () => void) => { c.translate(b.x + b.w / 2, b.y + b.h / 2); c.rotate(rot); c.translate(-(b.x + b.w / 2), -(b.y + b.h / 2)); draw() }

/** How well one colour reads on another (WCAG: 1 the same, 21 black on white) */
export function contrast(a: string, b: string): number {
  const lum = (h: string) => { const n = parseInt(h.slice(1, 7), 16); return [n >> 16, (n >> 8) & 255, n & 255].map(v => { const s = v / 255; return s <= .03928 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4 }).reduce((t, v, i) => t + v * [.2126, .7152, .0722][i], 0) }
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m)
  return (x + .05) / (y + .05)
}
const SIGNS: Record<string, 'cross' | 'tick'> = { '❌': 'cross', '✅': 'tick' }
const SIZE = { big: 1, mid: .62, small: .42 } as const
/** The words of a row with their colours: what the user typed takes the colour of the same word, else of the one in its place */
export function colorsOf(row: Painted['rows'][number], text: string): Array<{ t: string; c: string }> {
  const own = row.words.flatMap(w => w.t.split(' ').filter(Boolean).map(t => ({ t, c: w.c })))
  return text.split(/\s+/).filter(Boolean).map((t, i) => ({ t, c: own.find(o => o.t === t)?.c ?? own[Math.min(i, own.length - 1)]?.c ?? '#ffffff' }))
}

/** A painted cover: the picture, then the title on its paper, on a holder of ours, or straight over the picture */
function drawPainted(p: Pen, L: DesignLook, P: Painted, at: number) {
  p.fill(L.d.back.colors[0])
  if (L.frame) p.deco(c => frameOn(c, L.frame!, false))
  const zone: Box = { x: (P.zone.cx - P.zone.w / 2) / 100 * W, y: (P.zone.cy - P.zone.h / 2) / 100 * H, w: P.zone.w / 100 * W, h: P.zone.h / 100 * H }
  const held = !P.surface && P.holder !== 'none', paper = P.surface ?? (held ? P.holderColor : null), room = held ? grow(zone, -44, -34) : zone
  const c = p.c, rows = P.rows.flatMap((row, k) => {
    const id: TitleField = titleField(at, k), ch = p.changeOf(id), typed = (p.o.texts[id] ?? '').trim(), words = colorsOf(row, typed)
    let n = 0
    return ([...typed].length > 26 ? wrapRow(typed) : typed ? [typed] : []).map(line => {
      const fam = listFont(ch?.font)?.name ?? (ch?.font ? undefined : listFont(row.font)?.name), face = (listFont(ch?.font) ? 'heavy' : ch?.font as Face | undefined) ?? 'heavy'
      const list = line.split(/\s+/).map(() => words[n++]).filter(Boolean).map(w => ({ ...w, sign: SIGNS[w.t], t: ch?.caps === 'upper' ? w.t.toUpperCase() : ch?.caps === 'lower' ? w.t.toLowerCase() : w.t }))
      const t = list.map(w => w.t).join(' '), only = list.filter(w => !w.sign).map(w => w.t).join(' ')
      c.font = fontOf(t, face, 100, fam)
      const m = c.measureText(only || 'H'), a = m.actualBoundingBoxAscent, d = only ? m.actualBoundingBoxDescent : 0, gap = c.measureText(' ').width
      const wide = list.map(w => (w.sign ? a * 1.05 : c.measureText(w.t).width))
      return { id, t, face, fam, list, a, d, gap, wide, w: wide.reduce((s, v) => s + v, 0) + gap * (list.length - 1), size: SIZE[row.size] }
    })
  })
  if (!rows.length) return
  // (the letters as big as the place lets them be, by what they really fill: fonts leave very different space round theirs)
  const space = .17
  let lines: Array<{ px: number; ink: number }> = [], tall = 0
  for (let big = room.h; big > 12; big *= .97) {
    lines = rows.map(r => { const px = Math.min(big * r.size / (r.a + r.d) * 100, room.w / r.w * 100); return { px, ink: (r.a + r.d) * px / 100 } })
    tall = lines.reduce((n, l) => n + l.ink, 0) + space * Math.max(...lines.map(l => l.ink)) * (rows.length - 1)
    if (tall <= room.h) break
  }
  const between = space * Math.max(...lines.map(l => l.ink))
  let y = room.y + (room.h - tall) / 2
  const R = rows.map((r, i): Line => {
    const { px, ink } = lines[i], k = px / 100, w = r.w * k, x = room.x + (room.w - w) / 2
    let dx = 0
    const parts = r.list.map((q, j): Part => {
      const part: Part = { t: q.t, x: dx, w: r.wide[j] * k, color: wordOn(q.c, paper), edge: edgeOf(wordOn(q.c, paper), P.edge, paper), sign: q.sign }
      dx += part.w + r.gap * k
      return part
    })
    const line: Line = { id: r.id, t: r.t, key: false, px, font: fontOf(r.t, r.face, px, r.fam), w, a: r.a * k, x, y0: y, y: y + r.a * k, y1: y + ink, parts }
    y += ink + between
    return line
  })
  const turn = P.tilt * Math.PI / 180, mid = { x: zone.x + zone.w / 2, y: zone.y + zone.h / 2 }
  if (held) holder(p, P, grow(around(R), 44, 34), mid, turn)
  else if (!P.surface) {
    // (straight over the picture: a soft dark patch behind it)
    const b = around(R), rad = Math.max(b.w, b.h) * .72
    p.deco(q => { q.translate(b.x + b.w / 2, b.y + b.h / 2); q.scale(1, Math.min(1, (b.h + 240) / (b.w + 60))); q.fillStyle = p.rad(0, 0, rad, [[0, 'rgba(0,0,0,.42)'], [.6, 'rgba(0,0,0,.28)'], [1, 'rgba(0,0,0,0)']]); q.fillRect(-rad, -rad, 2 * rad, 2 * rad) })
  }
  // The title leans as one: each row round its own middle, that middle moved round the title's
  for (const id of new Set(R.map(r => r.id))) {
    const mine = R.filter(r => r.id === id), b = around(mine), [dx, dy] = swing(b, mid, turn)
    p.text(mine.map(r => ({ ...r, x: r.x + dx, y0: r.y0 + dy, y: r.y + dy, y1: r.y1 + dy })), { color: '#ffffff', turn, shadow: paper ? undefined : ['rgba(0,0,0,.45)', 16, 6] })
  }
}
/** How far a box's middle goes when everything turns round `mid` */
const swing = (b: Box, mid: { x: number; y: number }, turn: number): [number, number] => {
  const x = b.x + b.w / 2 - mid.x, y = b.y + b.h / 2 - mid.y
  return [x * Math.cos(turn) - y * Math.sin(turn) - x, x * Math.sin(turn) + y * Math.cos(turn) - y]
}
/** A word's colour on its paper: its own, unless it is nearly the paper's (a pink word on a pink box, 2026-12-21): black or white then */
export const wordOn = (word: string, paper: string | null): string => (paper && contrast(word, paper) < 1.5 ? (contrast('#ffffff', paper) >= 3 ? '#ffffff' : '#0b0b0b') : word)
/** A word's edge: none where it reads on its paper; else the cover's own edge, or black or white when that is too near the word's colour */
export const edgeOf = (word: string, edge: string, paper: string | null): string | null =>
  (paper && contrast(word, paper) >= 2.6 ? null : contrast(word, edge) >= 3 ? edge : contrast(word, '#0b0b0b') >= 3 ? '#0b0b0b' : '#ffffff')

/** What we draw behind a painted cover's title */
function holder(p: Pen, P: Painted, box: Box, mid: { x: number; y: number }, turn: number) {
  const wide = P.holder === 'banner', b0 = wide ? { x: -90, y: box.y, w: W + 180, h: box.h } : box, [dx, dy] = swing(b0, mid, turn), b = { ...b0, x: b0.x + dx, y: b0.y + dy }, color = P.holderColor
  p.el('holder', 'shape', b, c => {
    p.shadow('rgba(0,0,0,.5)', 30, 12)
    c.fillStyle = color
    if (P.holder === 'torn') {
      for (const [fill, off] of [['#ffffff', 0], [color, 9]] as const) {
        const r = random(5)
        c.fillStyle = fill; c.beginPath(); c.moveTo(b.x + off, b.y + off)
        for (let x = b.x; x < b.x + b.w; x += 28) c.lineTo(Math.max(b.x + off, Math.min(b.x + b.w - off, x)), b.y + off + r() * 14)
        c.lineTo(b.x + b.w - off, b.y + off)
        for (let x = b.x + b.w; x > b.x; x -= 28) c.lineTo(Math.max(b.x + off, Math.min(b.x + b.w - off, x)), b.y + b.h - off - r() * 14)
        c.closePath(); c.fill(); p.shadow('transparent', 0)
      }
    } else if (P.holder === 'note') {
      c.fillRect(b.x, b.y, b.w, b.h); p.shadow('transparent', 0); c.fillStyle = 'rgba(255,255,255,.55)'; c.fillRect(b.x + b.w / 2 - 90, b.y - 26, 180, 52)
    } else if (P.holder === 'tag') {
      const tip = Math.min(60, b.x - 12 > 0 ? b.x - 12 : 24)
      c.beginPath(); c.moveTo(b.x - tip, b.y + b.h / 2); c.lineTo(b.x, b.y); c.lineTo(b.x + b.w, b.y); c.lineTo(b.x + b.w, b.y + b.h); c.lineTo(b.x, b.y + b.h); c.closePath(); c.fill()
      p.shadow('transparent', 0); c.fillStyle = 'rgba(0,0,0,.55)'; c.beginPath(); c.arc(b.x - tip * .3, b.y + b.h / 2, 13, 0, 7); c.fill()
    } else if (P.holder === 'bubble') {
      c.beginPath(); roundRect(c, b.x, b.y, b.w, b.h, 56); c.fill()
      const down = P.zone.cy < 50, y = down ? b.y + b.h - 2 : b.y + 2, x = b.x + b.w * .5
      p.shadow('transparent', 0); c.beginPath(); c.moveTo(x - 46, y); c.lineTo(x + 46, y); c.lineTo(x + 70, y + (down ? 84 : -84)); c.closePath(); c.fill()
    } else if (P.holder === 'banner') c.fillRect(b.x, b.y, b.w, b.h)
    else { c.beginPath(); roundRect(c, b.x, b.y, b.w, b.h, 26); c.fill() }
  }, false, turn)
}

/** Draws one designed cover; `at`: its place in the list */
export function drawDesign(p: Pen, L: DesignLook, at: number) {
  if (L.d.paint) { drawPainted(p, L, L.d.paint, at); return }
  // (words on top need room above the head: not when the hair runs off the video's top, which pins the head to the
  // cover's top, 2026-12-13)
  const { d } = L, n = L.people.length, top = d.place === 'top' && !L.people.some(m => m.photo.head && m.photo.head.top < 3)
  // Where the people stand: under the words, or above them
  const crew = L.people.map((m, i) => {
    const head = HEAD[m.size] * (n === 2 ? .85 : 1)
    return { ...m, head, cx: n === 2 ? (i ? 770 : 310) : SIDE_X[m.side], top: top ? 830 + (HEAD.big - head) * .3 : 300 + (HEAD.big - head) * .6 }
  })
  const first = crew[0], hx = first?.cx ?? 540, hy = first ? first.top + first.head * .5 : (top ? 1200 : 600)
  back(p, L, hx, hy, top)
  const floor = top ? H : 1140
  crew.forEach((m, i) => p.person(m.cx, m.top, m.head, {
    photo: m.photo, img: m.img, id: i ? `person${i + 1}` : 'person', outline: d.outline ?? undefined, floor,
    span: n === 2 ? (i ? [500, W] : [0, 580]) : undefined,
  }))
  if (d.back.kind === 'vs' && n === 2) {
    const y = crew[0].top + crew[0].head * .55
    p.el('vs', 'shape', { x: 420, y: y - 120, w: 240, h: 240 }, c => {
      p.shadow('rgba(0,0,0,.55)', 30, 10); c.fillStyle = '#ffd60a'; c.beginPath(); c.arc(540, y, 112, 0, 7); c.fill(); p.shadow('transparent', 0)
      c.lineWidth = 12; c.strokeStyle = '#000'; c.stroke()
      c.font = fontOf('VS', 'heavy', 130); c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = '#000'; c.fillText('VS', 540, y + 8)
    })
  }

  // The words' place: the grid's safe part, round the small tab and the fact strip
  const label = d.chip === 'label' && p.o.texts.label.trim(), strip = d.chip === 'strip' && p.o.texts.strip.trim()
  const zone: Box = top ? { x: 70, y: label ? 370 : 255, w: 940, h: 0 } : { x: 70, y: 1150, w: 940, h: 0 }
  zone.h = top ? 790 - zone.y : (strip ? 1560 : 1670) - zone.y
  const filled = ['banner', 'torn', 'note', 'tag', 'bubble', 'strip'].includes(d.holder)
  // (over the picture, the words get a dark fade behind them)
  if (!filled && (n || d.back.kind === 'frame' || d.back.kind === 'blur' || d.back.kind === 'photo')) {
    if (top) p.fill(p.lin(0, 0, 0, 900, [[0, 'rgba(0,0,0,.9)'], [.65, 'rgba(0,0,0,.6)'], [1, 'rgba(0,0,0,0)']]), 0, 0, W, 900)
    else p.shade(floor - 220, 1640)
  }
  const inner = filled ? grow(zone, -50, -45) : zone
  const R = p.lay(rowsFor(p, L), inner, { f: d.font, px: 150, keyPx: 290, gap: 30, pad: d.holder === 'box' ? 34 : 0, v: top ? 'top' : 'end' })
  if (R.length) words(p, L, R, hx, hy)

  if (label) {
    const b: Box = { x: 70, y: 255, w: 640, h: 92 }, lines = p.lay({ rows: [p.o.texts.label.trim()], key: -1, ids: ['label'] }, grow(b, -26, -14), { f: 'sans', px: 64, left: true, v: 'mid' })
    if (lines.length) {
      const box = grow(around(lines), 26, 16)
      p.el('label-box', 'shape', box, () => p.save(() => { p.shadow('rgba(0,0,0,.4)', 18, 6); p.round(box.x, box.y, box.w, box.h, 18, d.accent) }))
      p.text(lines, { color: inkOn(d.accent) })
    }
  }
  if (strip) {
    const b: Box = { x: 0, y: 1585, w: W, h: 95 }
    p.el('strip-box', 'shape', b, c => { c.fillStyle = '#0b0b0b'; c.fillRect(b.x, b.y, b.w, b.h); c.fillStyle = d.accent; c.fillRect(0, b.y, 30, b.h) })
    p.text(p.lay({ rows: [p.o.texts.strip.trim()], key: -1, ids: ['strip'] }, { x: 70, y: 1597, w: 940, h: 72 }, { f: 'sans', px: 60, v: 'mid' }), { color: '#ffffff' })
  }
  const emojis = (d.emojis ?? []).filter(e => p.o.stickers.has(e)).slice(0, 3)
  if (emojis.length) placeEmojis(p, emojis, crew, R.length ? around(R) : null, !!label, !!strip)
  else if (d.sticker && n < 2 && first) {
    const x = first.side === 'right' ? 230 : 860, y = top ? first.top + 120 : first.top + first.head * .45
    p.object(x, y, 200, { rot: -.15, white: true, ring: null, arrow: null })
  }
  // (no brand logo: user, 2026-12-13, the brand kit's logo showed on every cover)
}

/**
 * The emojis that fit what is said, round the face and the words: never on a face, the words, the tab or the strip,
 * nor on each other, and inside the grid's safe part. Each one the user can move, size or delete
 */
function placeEmojis(p: Pen, names: string[], crew: Array<{ cx: number; top: number; head: number }>, words: Box | null, label: boolean, strip: boolean) {
  const faces: Box[] = crew.map(m => ({ x: m.cx - m.head * .45, y: m.top - 20, w: m.head * .9, h: m.head * 1.05 }))
  const keep: Box[] = [...faces, ...(words ? [grow(words, 24, 24)] : []), ...(label ? [{ x: 60, y: 245, w: 660, h: 112 }] : []), ...(strip ? [{ x: 0, y: 1575, w: W, h: 105 }] : [])]
  const spots: Array<[number, number]> = []
  for (const m of crew) spots.push([m.cx + m.head * .8, m.top + m.head * .25], [m.cx - m.head * .8, m.top + m.head * .5], [m.cx + m.head * .85, m.top + m.head * .95], [m.cx - m.head * .85, m.top + m.head * 1.05])
  if (words) spots.push([words.x + words.w + 40, words.y + 20], [words.x - 40, words.y + words.h - 20], [words.x + words.w + 30, words.y + words.h], [words.x - 30, words.y])
  spots.push([180, 420], [900, 420], [180, 1450], [900, 1450], [540, 300])
  const hit = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
  names.forEach((name, i) => {
    const s = i ? 180 : 215
    for (const [sx, sy] of spots) {
      const x = Math.min(W - s / 2 - 24, Math.max(s / 2 + 24, sx)), y = Math.min(SAFE[1] - s / 2, Math.max(SAFE[0] + s / 2, sy))
      const box = { x: x - s / 2, y: y - s / 2, w: s, h: s }
      if (keep.some(k => hit(k, box))) continue
      keep.push(box)
      p.sticker(name, x, y, s, i % 2 ? .16 : -.14, { white: true }, `emoji-${name}`)
      return
    }
  })
}

/** The words on what the design put them on, in colours that read on it */
function words(p: Pen, L: DesignLook, R: Line[], hx: number, hy: number) {
  const { d } = L, bb = around(R)
  const shape = (id: string, box: Box, draw: (c: Ctx) => void) => p.el(id, 'shape', box, c => { p.shadow('rgba(0,0,0,.5)', 30, 12); draw(c) })
  const over = (fill: string, key?: string) => p.text(R, { color: readable(d.text, fill), keyColor: key ?? readable(d.key, fill) })
  switch (d.holder) {
    case 'banner': {
      const b: Box = { x: -60, y: bb.y - 50, w: W + 120, h: bb.h + 100 }
      shape('holder', b, c => turned(c, b, -.04, () => { c.fillStyle = d.accent; c.fillRect(b.x, b.y, b.w, b.h) }))
      over(d.accent); return
    }
    case 'torn': {
      const b = grow(bb, 60, 50), paper = '#fbfaf5'
      shape('holder', b, c => turned(c, b, -.025, () => {
        const r = random(3)
        c.fillStyle = paper; c.beginPath(); c.moveTo(b.x, b.y)
        for (let x = b.x; x <= b.x + b.w; x += 30) c.lineTo(x, b.y + r() * 16)
        for (let x = b.x + b.w; x >= b.x; x -= 30) c.lineTo(x, b.y + b.h - r() * 16)
        c.closePath(); c.fill()
      }))
      over(paper, far(d.accent, paper) ? d.accent : '#111111'); return
    }
    case 'note': {
      const b = grow(bb, 64, 60), paper = light(d.accent) > .6 ? d.accent : '#ffe66b'
      shape('holder', b, c => turned(c, b, .035, () => {
        c.fillStyle = paper; c.fillRect(b.x, b.y, b.w, b.h)
        p.shadow('transparent', 0); c.fillStyle = 'rgba(255,255,255,.55)'; c.fillRect(b.x + b.w / 2 - 90, b.y - 26, 180, 52)
      }))
      p.text(R, { color: '#1a1a1a', keyColor: far(d.key, paper) ? d.key : far('#d0021b', paper) ? '#d0021b' : '#111111' }); return
    }
    case 'tag': {
      const b = grow(bb, 60, 46), tip = 70
      shape('holder', { ...b, x: b.x - tip, w: b.w + tip }, c => turned(c, b, -.05, () => {
        c.fillStyle = d.accent; c.beginPath(); c.moveTo(b.x - tip, b.y + b.h / 2); c.lineTo(b.x, b.y); c.lineTo(b.x + b.w, b.y); c.lineTo(b.x + b.w, b.y + b.h); c.lineTo(b.x, b.y + b.h); c.closePath(); c.fill()
        p.shadow('transparent', 0); c.fillStyle = 'rgba(0,0,0,.55)'; c.beginPath(); c.arc(b.x - tip * .35, b.y + b.h / 2, 16, 0, 7); c.fill()
      }))
      over(d.accent); return
    }
    case 'bubble': {
      const b = grow(bb, 56, 46), fill = '#ffffff'
      // (its tail towards the face, from the edge nearest it)
      const up = hy < b.y, tx = Math.min(b.x + b.w - 120, Math.max(b.x + 120, hx)), ty = up ? b.y : b.y + b.h
      shape('holder', b, c => {
        c.fillStyle = fill; c.beginPath(); roundRect(c, b.x, b.y, b.w, b.h, 60); c.fill()
        c.beginPath(); c.moveTo(tx - 50, ty); c.lineTo(tx + 50, ty); c.lineTo(tx + (hx > tx ? 90 : -90), ty + (up ? -110 : 110)); c.closePath(); c.fill()
      })
      over(fill, far(d.key, fill) ? d.key : far(d.accent, fill) ? d.accent : '#111111'); return
    }
    case 'strip': {
      const b: Box = { x: 0, y: bb.y - 40, w: W, h: bb.h + 80 }
      shape('holder', b, c => { c.fillStyle = '#0b0b0b'; c.fillRect(b.x, b.y, b.w, b.h); c.fillStyle = d.accent; c.fillRect(0, b.y, 30, b.h) })
      over('#0b0b0b'); return
    }
  }
  // Straight over the picture: outlined, so they read on anything
  const stroke = { stroke: 26, strokeColor: inkOn(d.text), depth: 9 }
  if (d.holder === 'box') p.text(R, { color: d.text, keyColor: readable(d.key, d.accent), box: d.accent, ...stroke })
  else if (d.holder === 'mark') p.text(R, { color: d.text, keyColor: readable(d.key, d.accent), mark: d.accent, ...stroke })
  else if (d.holder === 'underline') p.text(R, { color: d.text, keyColor: d.key, line: d.accent, ...stroke })
  else p.text(R, { color: d.text, keyColor: d.key, ...stroke })
}
