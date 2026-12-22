import { loadFamilies, loadFonts } from './fonts'
import { drawDesign } from './design'
import { H, Pen, W, type Cover, type DesignLook, type El } from './pen'
import { asDrawn, COVER_PICTURES, DESIGN_BASE, MAX_DESIGNS, photosOf, textsOf, type Custom, type Design, type ThumbChoice, type ThumbReady } from './types'

export { freeLayers } from './pen'

const images = new Map<string, Promise<HTMLImageElement | null>>()
/** A picture the canvas may read back (the bucket allows it); null when it can't be had. Kept by its path: a signed link changes */
function picture(url: string | null | undefined): Promise<HTMLImageElement | null> {
  if (!url) return Promise.resolve(null)
  const key = url.split('?')[0]
  let p = images.get(key)
  if (!p) {
    p = new Promise(done => {
      const i = new Image()
      i.crossOrigin = 'anonymous'
      i.onload = () => done(i)
      i.onerror = () => { images.delete(key); done(null) }
      i.src = url
    })
    images.set(key, p)
  }
  return p
}
export const stickerUrl = (name: string) => `/thumbnail/stickers/${name}.webp`

/**
 * The AI's designs' pictures. Someone picked for the cover (`who`) is on every design, in its first person's place;
 * else each design's own people, the one talking in the photo the user chose, if they chose one
 */
async function designLooks(t: ThumbReady, choice: ThumbChoice | null, who: string | null | undefined): Promise<Map<number, DesignLook>> {
  const looks = await Promise.all((t.plan.designs ?? []).slice(0, MAX_DESIGNS).map(asDrawn).map(async (d: Design, i): Promise<[number, DesignLook]> => {
    // (painted: the people are in the picture)
    // (its picture asked for once more when it does not come: a title on a plain colour is no cover)
    if (d.paint) return [DESIGN_BASE + i, { d, people: [], bg: null, frame: await picture(d.paint.url) ?? await picture(d.paint.url) }]
    const crew = who ? [{ ...(d.people[0] ?? { side: 'center' as const, size: 'big' as const }), who, photo: who === (choice?.who ?? null) ? choice?.photo ?? 0 : 0 }] : d.people
    const people = (await Promise.all(crew.map(async m => {
      // (a pick not cut out: left off, never the one talking twice)
      if (m.who && t.picks?.[m.who]?.status !== 'done') return []
      const ps = photosOf(t, m.who), photo = ps[Math.min(m.who === null && choice?.photo ? choice.photo : m.photo, ps.length - 1)]
      const img = photo ? await picture(photo.url) : null
      return photo && img ? [{ photo, img, side: m.side, size: m.size }] : []
    }))).flat()
    const [bg, frame] = await Promise.all([picture(people[0]?.photo.bg ?? t.photos[0]?.bg), picture(d.back.kind === 'frame' || d.back.kind === 'photo' ? d.back.url : null)])
    return [DESIGN_BASE + i, { d, people, bg, frame }]
  }))
  return new Map(looks)
}

/**
 * Everything a clip's covers are drawn from, loaded: fonts, the chosen photo, its background, stickers. Never the brand
 * kit's logo (user, 2026-12-13: it showed on every cover); its name and colours stay for the styles that use them
 */
export async function loadCover(t: ThumbReady, choice: ThumbChoice | null, who: string | null | undefined = choice?.who): Promise<Cover> {
  // (the people on it: `who` for a card of someone else, else the cover's own)
  const theirs = photosOf(t, who), photo = theirs[who === (choice?.who ?? null) ? Math.min(choice?.photo ?? 0, theirs.length - 1) : 0] ?? null
  const texts = textsOf(t.plan, choice, t.brand)
  // (pictures off: only a sticker the user picked, none put on by itself)
  const sticker = choice?.sticker === 'none' ? null : choice?.sticker ?? (COVER_PICTURES ? t.plan.stickers[0] : null) ?? null
  const items = Object.values(choice?.custom ?? {}).flatMap(c => c.items)
  // (and the emojis the AI put on its designs)
  const names = [...new Set([...(sticker ? [sticker] : []), ...items.flatMap(i => i.sticker ?? []), ...(t.plan.designs ?? []).flatMap(d => asDrawn(d).emojis ?? [])])]
  const keys = [...new Set(items.flatMap(i => i.key ?? []))]
  // (fonts of the list a line was set in)
  const families = Object.values(choice?.custom ?? {}).flatMap(c => Object.values(c.o).flatMap(v => v.font ?? []))
    .concat((t.plan.designs ?? []).flatMap(d => d.paint?.rows.map(r => r.font) ?? []))
  const [person, bg, logo, stickers, photos, designs] = await Promise.all([
    picture(photo?.url), picture(photo?.bg), picture(null), Promise.all(names.map(n => picture(stickerUrl(n)))),
    Promise.all(keys.map(k => picture(t.uploads[k]))), designLooks(t, choice, who), loadFonts([...Object.values(texts), ...items.map(i => i.text ?? '')]), loadFamilies(families, Object.values(texts)),
  ])
  const missing = [...designs.values()].filter(l => l.d.paint && !l.frame).length
  if (missing && missing === designs.size) throw new Error('The covers could not be loaded. Check your connection and try again.')
  if (photo && !person) throw new Error('The photo could not be loaded. Check your connection and try again.')
  return { photo, person, bg, logo, brand: t.brand, texts, sticker, designs, photos: new Map(keys.flatMap((k, i) => (photos[i] ? [[k, photos[i]!] as const] : []))), stickers: new Map(names.flatMap((n, i) => (stickers[i] ? [[n, stickers[i]!] as const] : []))) }
}

/** Draws one cover, `width` pixels wide, with the user's changes to it; gives back what is on it, the front one last */
export function drawCover(canvas: HTMLCanvasElement, cover: Cover, style: number, width: number, custom?: Custom): El[] {
  const height = Math.round(width * H / W)
  // (setting a size clears the canvas: only when it changes, so dragging doesn't flicker)
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height }
  const c = canvas.getContext('2d')!
  c.imageSmoothingQuality = 'high'
  const pen = new Pen(c, width / W, cover, custom)
  const look = cover.designs?.get(style)
  // (no design of that number: nothing drawn; the 20 pre-built styles are gone, 2026-12-19)
  if (look?.d.paint && !look.frame) {
    c.fillStyle = '#0b0b0d'; c.fillRect(0, 0, width, height)
    c.fillStyle = 'rgba(255,255,255,.7)'; c.font = `600 ${Math.round(width * .055)}px sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle'
    c.fillText('This cover didn’t load', width / 2, height / 2)
    return []
  }
  if (look) drawDesign(pen, look, style - DESIGN_BASE)
  else { c.fillStyle = '#0b0b0d'; c.fillRect(0, 0, width, height) }
  return pen.finish()
}

/** The picture to save: 1080 x 1920 JPG */
export async function coverFile(cover: Cover, style: number, custom?: Custom): Promise<Blob> {
  const look = cover.designs?.get(style)
  if (look?.d.paint && !look.frame) throw new Error('This cover’s picture didn’t load. Check your connection, close this and open it again.')
  const canvas = document.createElement('canvas')
  drawCover(canvas, cover, style, W, custom)
  const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/jpeg', .93))
  canvas.width = canvas.height = 0
  if (!blob) throw new Error('The picture could not be made. Try again.')
  return blob
}
