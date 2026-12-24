import { fontOf, listFont, type Face } from './fonts'
import { H, roundRect, W, wrapRow, type Box, type Ctx, type DesignLook, type Line, type Part, type Pen } from './pen'
import { titleField, type Painted, type TitleField } from './types'

// ── Draws a real-moment cover: the clip's frame and its title (types.ts Painted) ──
// The words stay off the faces and inside Instagram's grid (pen.ts SAFE), readable whatever the colours; the user can move them.

/** Numbers that look random but are the same every time (the card and the download match) */
const random = (n: number) => () => (n = (n * 9301 + 49297) % 233280) / 233280

const around = (R: Line[]): Box => {
  const x = Math.min(...R.map(r => r.x)), y = Math.min(...R.map(r => r.y0))
  return { x, y, w: Math.max(...R.map(r => r.x + r.w)) - x, h: Math.max(...R.map(r => r.y1)) - y }
}
const grow = (b: Box, dx: number, dy: number): Box => ({ x: b.x - dx, y: b.y - dy, w: b.w + 2 * dx, h: b.h + 2 * dy })

/** A frame filling the cover */
function frameOn(c: Ctx, img: HTMLImageElement) {
  const k = Math.max(W / img.naturalWidth, H / img.naturalHeight), w = img.naturalWidth * k, h = img.naturalHeight * k
  c.drawImage(img, (W - w) / 2, (H - h) / 2, w, h)
}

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
  if (L.frame) p.deco(c => frameOn(c, L.frame!))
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
  else if (P.shade) {
    // (a real-moment cover: a soft dark band across behind the title, so white words read on any picture; near the top
    // a fade down from the top edge, a band showed as a grey stripe on a pale wall)
    const b = around(R), top = b.y <= .2 * H, y0 = top ? 0 : b.y - .1 * H, y1 = b.y + b.h + .1 * H
    p.deco(q => {
      const g = q.createLinearGradient(0, y0, 0, y1)
      if (top) { g.addColorStop(0, 'rgba(0,0,0,.62)'); g.addColorStop(.7, 'rgba(0,0,0,.35)'); g.addColorStop(1, 'rgba(0,0,0,0)') }
      else { g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(.3, 'rgba(0,0,0,.42)'); g.addColorStop(.7, 'rgba(0,0,0,.42)'); g.addColorStop(1, 'rgba(0,0,0,0)') }
      q.fillStyle = g; q.fillRect(0, y0, W, y1 - y0)
    })
  } else if (!P.surface) {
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
  // (only real-moment covers now: the drawn designs went, 2026-12-24; their code is on the branch bokka-thumbnails)
  if (L.d.paint) drawPainted(p, L, L.d.paint, at)
}


