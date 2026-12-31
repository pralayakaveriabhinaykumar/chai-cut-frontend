import { fontOf, listFont, rowFont, type Face } from './fonts'
import { H, roundRect, W, wrapRow, type Box, type Ctx, type DesignLook, type Line, type Part, type Pen } from './pen'
import { titleField, type LineLook, type Painted, type TitleField } from './types'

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
  if (P.lines) {
    // (a graphic cover: its lines in their places, some behind the person; all in front of the words behind is one picture)
    const all = [{ ...P.lines, zone: P.zone, rows: P.rows }, ...P.blocks ?? []]
    let k = 0
    const at0 = all.map(b => { const n = k; k += b.rows.length; return n })
    for (const behind of [true, false]) {
      all.forEach((b, n) => { if (!!b.behind === behind) drawWords(p, { ...P, holder: 'none', surface: null, shade: false, tilt: b.turn ?? 0 }, b.rows, b.zone, at, at0[n], false, b) })
      if (behind && P.front && L.front) { const f = P.front; p.deco(c => c.drawImage(L.front!, f.x / 100 * W, f.y / 100 * H, f.w / 100 * W, f.h / 100 * H)) }
    }
    return
  }
  const title = drawWords(p, P, P.rows, P.zone, at, 0, true)
  // (L4: the person again, over the big word: it runs behind their head; then the line in front of them)
  if (P.front && L.front) {
    const f = P.front, box: Box = { x: f.x / 100 * W, y: f.y / 100 * H, w: f.w / 100 * W, h: f.h / 100 * H }
    p.el('person', 'person', box, c => c.drawImage(L.front!, box.x, box.y, box.w, box.h))
  }
  // (more words in places of their own: the checklist's things, left-aligned, each row its own field after the title's)
  let k = P.rows.length
  for (const b of P.blocks ?? []) {
    drawWords(p, { ...P, holder: 'none', surface: null, tilt: 0, shade: false }, b.rows, b.zone, at, k, false)
    k += b.rows.length
  }
  // (phase 3, user 25 Dec: the extras, each a thing the user can move, size or delete)
  if (title) extras(p, P, title)
  if (P.vs) {
    const s = P.vs.size / 100 * W, x = P.vs.x / 100 * W, y = P.vs.y / 100 * H
    p.el('vs', 'shape', { x: x - s / 2, y: y - s / 2, w: s, h: s }, c => {
      p.shadow('rgba(0,0,0,.55)', 26, 8); c.fillStyle = '#ffd60a'; c.beginPath(); c.arc(x, y, s / 2, 0, 7); c.fill(); p.shadow('transparent', 0)
      c.lineWidth = Math.max(6, s * .05); c.strokeStyle = '#0b0b0b'; c.stroke()
      c.font = fontOf('VS', 'heavy', s * .42); c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = '#0b0b0b'; c.fillText('VS', x, y + s * .03)
    })
  }
}

/**
 * A cover's one icon, a sticker with a white edge, beside the title's real words (rule book 8, redone 25 Dec): at the end of
 * its lines, else on a corner just above or below them, else a corner of the safe area — never on a face (40 px round it), the VS badge, a banner, outside the margins and the safe
 * band, on the Shorts buttons, or over more than a quarter of the words. None when there is no such place
 */
function iconBeside(p: Pen, P: Painted, icon: NonNullable<Painted['icon']>, b: Box, others: Box[] = []) {
  const s = icon.size / 100 * W, m = .06 * W, top = .125 * H, bottom = .85 * H
  const faces = [...(P.faces ?? []).map(([x, y, w, h]): Box => ({ x: x / 100 * W - 40, y: y / 100 * H - 40, w: w / 100 * W + 80, h: h / 100 * H + 80 })), ...others]
  // (nor on the VS badge, nor on a banner, which runs the whole width at the title's height)
  if (P.vs) { const v = P.vs.size / 100 * W; faces.push({ x: P.vs.x / 100 * W - v / 2 - 30, y: P.vs.y / 100 * H - v / 2 - 30, w: v + 60, h: v + 60 }) }
  if (P.holder === 'banner') faces.push({ x: -100, y: b.y - 44, w: W + 200, h: b.h + 88 })
  const meet = (a: Box, o: Box) => Math.max(0, Math.min(a.x + a.w, o.x + o.w) - Math.max(a.x, o.x)) * Math.max(0, Math.min(a.y + a.h, o.y + o.h) - Math.max(a.y, o.y))
  const spots: Array<[number, number, number]> = [
    [b.x + b.w + s * .45, b.y + s * .4, 8], [b.x - s * .45, b.y + s * .4, -8],
    [b.x + b.w - s * .2, b.y - s * .42, 8], [b.x + s * .2, b.y - s * .42, -8],
    [b.x + b.w - s * .2, b.y + b.h + s * .42, 8], [b.x + s * .2, b.y + b.h + s * .42, -8],
    // (else a corner of the safe area, the lower left first, as the guide places them)
    [m + s / 2 + 10, bottom - s / 2 - 10, -8], [m + s / 2 + 10, top + s / 2 + 10, -8], [W - m - s / 2 - 10, top + s / 2 + 10, 8],
  ]
  for (const [x, y, turn] of spots) {
    const box: Box = { x: x - s / 2, y: y - s / 2, w: s, h: s }
    if (box.x < m || box.x + box.w > W - m || box.y < top || box.y + box.h > bottom) continue
    if (box.x + box.w > .88 * W && box.y + box.h > .55 * H && box.y < .88 * H) continue
    if (faces.some(f => meet(box, f) > 0) || meet(box, b) > .06 * s * s) continue
    p.sticker(icon.name, x, y, s, turn * Math.PI / 180, { white: true }, 'icon')
    return
  }
}

const RED = '#ff1c1c'
/** Our emojis on a cover — the topic icon, the reaction beside a face, the meme's laugh: OFF (user 25 Dec: they make a cover
 *  look cheap), also on covers made before. A sticker the user adds from the Add tab is theirs, and still drawn */
const EMOJIS = false
/** A box [x, y, w, h] % of the cover, in the cover's pixels */
const pct = ([x, y, w, h]: number[]): Box => ({ x: x / 100 * W, y: y / 100 * H, w: w / 100 * W, h: h / 100 * H })
const meets = (a: Box, o: Box) => Math.max(0, Math.min(a.x + a.w, o.x + o.w) - Math.max(a.x, o.x)) * Math.max(0, Math.min(a.y + a.h, o.y + o.h) - Math.max(a.y, o.y))
/** Inside the margins and the safe band, off the Shorts buttons */
const inSafe = (b: Box) => b.x >= .06 * W && b.x + b.w <= .94 * W && b.y >= .125 * H && b.y + b.h <= .85 * H && !(b.x + b.w > .88 * W && b.y + b.h > .55 * H && b.y < .88 * H)

/**
 * A cover's pictures (user 25 Dec), in this order, each left out when it has no place: a hand-drawn ring round the object
 * the title is about (not over the words, nor over much of a face); a curved arrow from the title's edge to just outside
 * that ring or the person's face, crossing no face and no words; a reaction emoji beside the main face at eye height or
 * just above it; the topic icon beside the words (iconBeside), off all of these
 */
function extras(p: Pen, P: Painted, title: Box) {
  const faces = (P.faces ?? []).map(pct), taken: Box[] = []
  const vs = P.vs ? { x: P.vs.x / 100 * W, y: P.vs.y / 100 * H, s: P.vs.size / 100 * W } : null
  if (vs) taken.push({ x: vs.x - vs.s / 2 - 20, y: vs.y - vs.s / 2 - 20, w: vs.s + 40, h: vs.s + 40 })
  let ring: { x: number; y: number; rx: number; ry: number } | null = null
  if (P.ring) {
    const b = pct(P.ring), r = { x: b.x + b.w / 2, y: b.y + b.h / 2, rx: b.w / 2 + 28, ry: b.h / 2 + 28 }, box: Box = { x: r.x - r.rx - 10, y: r.y - r.ry - 10, w: 2 * r.rx + 20, h: 2 * r.ry + 20 }
    if (meets(box, title) < .04 * box.w * box.h && faces.every(f => meets(box, f) < .15 * f.w * f.h) && !taken.some(t => meets(box, t) > 0)) {
      ring = r; p.ring(r.x, r.y, r.rx, r.ry, RED, 16, { rot: -.08 }); taken.push(box)
    }
  }
  // (the tip stops outside the ring, or outside the face's box, corners too)
  const target: { x: number; y: number; rx: number; ry: number; box?: boolean } | null = P.arrow?.at === 'thing' ? (ring ? { x: ring.x, y: ring.y, rx: ring.rx + 22, ry: ring.ry + 22 } : null)
    : P.arrow ? (() => { const f = pct(P.arrow!.to); return { x: f.x + f.w / 2, y: f.y + f.h / 2, rx: f.w / 2 + 44, ry: f.h / 2 + 44, box: true } })() : null
  if (target) {
    const cx = title.x + title.w / 2, cy = title.y + title.h / 2, g = 26, top = target.y - target.ry
    // (from the title's edge, so it ties the words to what it points at; else from the empty space beside it)
    const fromTitle: Array<[number, number]> = [[cx, title.y - g], [cx, title.y + title.h + g], [title.x - g, cy], [title.x + title.w + g, cy],
      [title.x + title.w * .2, title.y - g], [title.x + title.w * .8, title.y - g], [title.x + title.w * .2, title.y + title.h + g], [title.x + title.w * .8, title.y + title.h + g]]
    const beside: Array<[number, number]> = [[.15 * W, top - .05 * H], [.85 * W, top - .05 * H], [.13 * W, target.y], [.87 * W, target.y], [.15 * W, top + .02 * H], [.85 * W, top + .02 * H]]
    const keepOff = faces.map(f => grow(f, 12, 12))
    let best: { x0: number; y0: number; x1: number; y1: number; bend: number; len: number; boxes: Box[]; score: number } | null = null
    for (const [x0, y0, own] of [...fromTitle.map(q => [...q, 1] as const), ...beside.map(q => [...q, 0] as const)]) {
      const dx = x0 - target.x, dy = y0 - target.y, d = Math.hypot(dx, dy) || 1, ux = dx / d, uy = dy / d
      const r = target.box ? Math.min(target.rx / (Math.abs(ux) || 1e-9), target.ry / (Math.abs(uy) || 1e-9)) : 1 / Math.sqrt((ux / target.rx) ** 2 + (uy / target.ry) ** 2), x1 = target.x + ux * r, y1 = target.y + uy * r, len = Math.hypot(x0 - x1, y0 - y1)
      if (len < 140 || len > 650 || r >= d) continue
      for (const sign of [1, -1]) {
        const bend = sign * len * .22, mx = (x0 + x1) / 2 - (y1 - y0) / len * bend, my = (y0 + y1) / 2 + (x1 - x0) / len * bend
        const pts = Array.from({ length: 13 }, (_, i) => { const t = i / 12, u = 1 - t; return [u * u * x0 + 2 * u * t * mx + t * t * x1, u * u * y0 + 2 * u * t * my + t * t * y1] })
        const boxes = pts.map(([x, y]): Box => ({ x: x - 26, y: y - 26, w: 52, h: 52 }))
        if (boxes.some(b => !inSafe(b) || keepOff.some(f => meets(b, f) > 0) || taken.some(t => meets(b, t) > 0)) || boxes.slice(own ? 1 : 0).some(b => meets(b, grow(title, 10, 10)) > 0)) continue
        // (about 300 px long, the title's own start first)
        const score = Math.abs(len - 300) - (own ? 80 : 0)
        if (!best || score < best.score) best = { x0, y0, x1, y1, bend, len, boxes, score }
      }
    }
    if (best) { p.arrow(best.x0, best.y0, best.x1, best.y1, best.bend, RED, Math.max(24, Math.min(32, best.len * .12))); taken.push(...best.boxes) }
  }
  if (EMOJIS && P.react && faces.length) {
    const f = faces.reduce((a, b) => (b.w * b.h > a.w * a.h ? b : a)), s = P.react.size / 100 * W, g = s / 2 + 24
    const spots: Array<[number, number, number]> = [[f.x + f.w + g, f.y + f.h * .3, 10], [f.x - g, f.y + f.h * .3, -10], [f.x + f.w + g * .4, f.y - g, 10], [f.x - g * .4, f.y - g, -10]]
    for (const [x, y, turn] of spots) {
      const box: Box = { x: x - s / 2, y: y - s / 2, w: s, h: s }
      if (!inSafe(box) || faces.some(o => meets(box, grow(o, 14, 14)) > 0) || meets(box, title) > 0 || taken.some(t => meets(box, t) > 0)) continue
      p.sticker(P.react.name, x, y, s, turn * Math.PI / 180, { white: true }, 'react'); taken.push(grow(box, 20, 20))
      break
    }
  }
  if (EMOJIS && P.icon) iconBeside(p, P, P.icon, title, taken)
}

/** One block of a painted cover's words in its zone: as big as they fit, on their holder or paper, or shaded over the
 *  picture (`main`: the title; the others are plain, left-aligned); field ids from `offset`. The title's box when drawn */
function drawWords(p: Pen, P: Painted, prows: Painted['rows'], z: Painted['zone'], at: number, offset: number, main: boolean, look: LineLook = {}): Box | undefined {
  const zone: Box = { x: (z.cx - z.w / 2) / 100 * W, y: (z.cy - z.h / 2) / 100 * H, w: z.w / 100 * W, h: z.h / 100 * H }
  const held = !P.surface && P.holder !== 'none' && P.holder !== 'bars', paper = P.surface ?? (held ? P.holderColor : null), room = held ? grow(zone, -44, -34) : zone
  const c = p.c, rows = prows.flatMap((row, kk) => {
    const k = offset + kk, id: TitleField = titleField(at, k), ch = p.changeOf(id), typed = (p.o.texts[id] ?? '').trim(), words = colorsOf(row, typed)
    let n = 0
    // (a line of a graphic cover was fitted to its place as one line by the maker: only a longer one typed over it is broken)
    return ([...typed].length > (P.lines ? Math.max(26, [...row.words.map(w => w.t).join(' ')].length) : 26) ? wrapRow(typed) : typed ? [typed] : []).map(line => {
      const fam = listFont(ch?.font)?.name ?? (ch?.font ? undefined : !P.plain ? listFont(row.font)?.name : rowFont(row.font, row.words.map(w => w.t).join(' '), line)), face = (listFont(ch?.font) ? 'heavy' : ch?.font as Face | undefined) ?? 'heavy'
      const list = line.split(/\s+/).map(() => words[n++]).filter(Boolean).map(w => ({ ...w, sign: SIGNS[w.t], t: ch?.caps === 'upper' ? w.t.toUpperCase() : ch?.caps === 'lower' ? w.t.toLowerCase() : w.t }))
      const t = list.map(w => w.t).join(' '), only = list.filter(w => !w.sign).map(w => w.t).join(' ')
      c.font = fontOf(t, face, 100, fam)
      const m = c.measureText(only || 'H'), a = m.actualBoundingBoxAscent, d = only ? m.actualBoundingBoxDescent : 0, gap = c.measureText(' ').width
      const wide = list.map(w => (w.sign ? a * 1.05 : c.measureText(w.t).width))
      return { id, t, face, fam, list, a, d, gap, wide, w: wide.reduce((s, v) => s + v, 0) + gap * (list.length - 1), size: SIZE[row.size] }
    })
  })
  if (!rows.length) return undefined
  // (the title's key words, for its accent: the biggest rows, else the rows with a word in another colour than the first's)
  const accent = main && !P.surface && P.holder === 'none' ? P.accent : undefined
  let keys: number[] = []
  if (accent) {
    const top = Math.max(...rows.map(r => r.size)), c0 = rows[0].list[0]?.c
    keys = rows.map((_, i) => i).filter(i => rows[i].size === top)
    if (keys.length === rows.length) keys = rows.map((_, i) => i).filter(i => rows[i].list.some(q => !q.sign && q.c !== c0))
    if (keys.length === rows.length) keys = []
  }
  const keyColor = (i: number) => { const c0 = rows[0].list[0]?.c; return (rows[i].list.find(q => !q.sign && q.c !== c0) ?? rows[i].list[0])?.c ?? '#ffd60a' }
  // (the letters as big as the place lets them be, by what they really fill: fonts leave very different space round theirs)
  const bars = P.holder === 'bars', space = bars ? .36 : .17
  let lines: Array<{ px: number; ink: number }> = [], tall = 0
  for (let big = room.h; big > 12; big *= .97) {
    lines = rows.map(r => { const px = Math.min(big * r.size / (r.a + r.d) * 100, room.w / r.w * 100); return { px, ink: (r.a + r.d) * px / 100 } })
    // (covers v2: the key words are the biggest whatever their length; the lines round them at most three quarters of their size)
    if (P.plain && rows.some(r => r.size === 1) && rows.some(r => r.size < 1)) {
      const key = Math.min(...lines.filter((_, i) => rows[i].size === 1).map(l => l.px))
      lines = lines.map((l, i) => (rows[i].size < 1 && l.px > key * .75 ? { px: key * .75, ink: l.ink * key * .75 / l.px } : l))
    }
    tall = lines.reduce((n, l) => n + l.ink, 0) + space * Math.max(...lines.map(l => l.ink)) * (rows.length - 1)
    if (tall <= room.h) break
  }
  const between = space * Math.max(...lines.map(l => l.ink))
  let y = room.y + (room.h - tall) / 2
  const R = rows.map((r, i): Line => {
    const { px, ink } = lines[i], k = px / 100, w = r.w * k, x = ((look.align ?? (P.plain ? P.align : undefined)) === 'left' || !P.plain && !main) ? room.x : room.x + (room.w - w) / 2
    let dx = 0
    // (behind a highlighter swipe the words take a colour that reads on it)
    const on = accent === 'marker' && keys.includes(i) ? keyColor(i) : paper
    const parts = r.list.map((q, j): Part => {
      const part: Part = { t: q.t, x: dx, w: r.wide[j] * k, color: wordOn(q.c, on), edge: look.edge ? look.edge.c : P.plain ? null : edgeOf(wordOn(q.c, on), P.edge, on), sign: q.sign }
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
    // (a number: its strength, the worker's phone test asked for a darker one behind words on a light picture; phase 5)
    const b = around(R), top = b.y <= .2 * H, y0 = top ? 0 : b.y - .1 * H, y1 = b.y + b.h + .1 * H
    const k = typeof P.shade === 'number' ? Math.min(2, Math.max(0, P.shade)) : 1, a = (v: number) => `rgba(0,0,0,${Math.min(.92, v * k).toFixed(3)})`
    p.deco(q => {
      const g = q.createLinearGradient(0, y0, 0, y1)
      if (top) { g.addColorStop(0, a(.62)); g.addColorStop(.7, a(.35)); g.addColorStop(1, 'rgba(0,0,0,0)') }
      else { g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(.3, a(.42)); g.addColorStop(.7, a(.42)); g.addColorStop(1, 'rgba(0,0,0,0)') }
      q.fillStyle = g; q.fillRect(0, y0, W, y1 - y0)
    })
  } else if (bars) {
    // (each line on a strip of its own, as wide as the line)
    p.el('holder', 'shape', grow(around(R), 30, 24), q => { q.fillStyle = P.holderColor; for (const l of R) q.fillRect(l.x - 30, l.y0 - 24, l.w + 60, l.y1 - l.y0 + 48) })
  } else if (!P.surface && main && !P.plain) {
    // (straight over the picture: a soft dark patch behind it)
    const b = around(R), rad = Math.max(b.w, b.h) * .72
    p.deco(q => { q.translate(b.x + b.w / 2, b.y + b.h / 2); q.scale(1, Math.min(1, (b.h + 240) / (b.w + 60))); q.fillStyle = p.rad(0, 0, rad, [[0, 'rgba(0,0,0,.42)'], [.6, 'rgba(0,0,0,.28)'], [1, 'rgba(0,0,0,0)']]); q.fillRect(-rad, -rad, 2 * rad, 2 * rad) })
  }
  // The accent on the key words, under them: a highlighter swipe, slanted a little, or a brush stroke
  for (const i of keys) {
    const l = R[i], ink = l.y1 - l.y0, col = keyColor(i)
    if (accent === 'marker') p.deco(q => { q.save(); q.translate(l.x + l.w / 2, (l.y0 + l.y1) / 2); q.rotate(-.025); q.fillStyle = col; q.beginPath(); roundRect(q, -l.w / 2 - 22, -ink / 2 - 14, l.w + 44, ink + 28, 14); q.fill(); q.restore() })
    else p.deco(q => { q.save(); q.strokeStyle = col; q.lineCap = 'round'; q.lineWidth = Math.max(10, ink * .16); q.beginPath(); q.moveTo(l.x - 6, l.y1 + ink * .14); q.quadraticCurveTo(l.x + l.w / 2, l.y1 + ink * .26, l.x + l.w + 10, l.y1 + ink * .08); q.stroke(); q.restore() })
  }
  if (look.box) {
    // (its label hugs the letters, a hard shadow under it)
    const b = around(R), box = grow({ ...b, y: zone.y, h: zone.h }, zone.h * .23, zone.h * .19)
    p.el('label', 'shape', box, q => { q.fillStyle = look.drop ?? '#111111'; q.fillRect(box.x + 10, box.y + 12, box.w, box.h); q.fillStyle = look.box!; q.fillRect(box.x, box.y, box.w, box.h) }, false, turn)
  }
  // The title leans as one: each row round its own middle, that middle moved round the title's
  for (const id of new Set(R.map(r => r.id))) {
    const mine = R.filter(r => r.id === id), b = around(mine), [dx, dy] = swing(b, mid, turn)
    p.text(mine.map(r => ({ ...r, x: r.x + dx, y0: r.y0 + dy, y: r.y + dy, y1: r.y1 + dy })), { color: '#ffffff', turn, shadow: paper || P.plain ? undefined : ['rgba(0,0,0,.45)', 16, 6], edgeW: look.edge?.w })
  }
  return around(R)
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


