import { loadFamilies, loadFonts } from './fonts'
import { H, Pen, W, type Cover, type El } from './pen'
import { COVERS } from './styles'
import { photosOf, textsOf, type Custom, type ThumbChoice, type ThumbReady } from './types'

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
/** Stickers the styles use themselves */
const OWN = ['police', 'mic', 'question', 'pin', 'boom', 'point-right', 'point-down']

/** Everything a clip's covers are drawn from, loaded: fonts, the chosen photo, its background, the logo, stickers */
export async function loadCover(t: ThumbReady, choice: ThumbChoice | null, who: string | null | undefined = choice?.who): Promise<Cover> {
  // (the people on it: `who` for a card of someone else, else the cover's own)
  const theirs = photosOf(t, who), photo = theirs[who === (choice?.who ?? null) ? Math.min(choice?.photo ?? 0, theirs.length - 1) : 0] ?? null
  const texts = textsOf(t.plan, choice, t.brand)
  const sticker = choice?.sticker === 'none' ? null : choice?.sticker ?? t.plan.stickers[0] ?? null
  const items = Object.values(choice?.custom ?? {}).flatMap(c => c.items)
  const names = [...new Set([...OWN, ...(sticker ? [sticker] : []), ...items.flatMap(i => i.sticker ?? [])])]
  const keys = [...new Set(items.flatMap(i => i.key ?? []))]
  // (fonts of the list a line was set in)
  const families = Object.values(choice?.custom ?? {}).flatMap(c => Object.values(c.o).flatMap(v => v.font ?? []))
  const [person, bg, logo, stickers, photos] = await Promise.all([
    picture(photo?.url), picture(photo?.bg), picture(t.brand?.logo), Promise.all(names.map(n => picture(stickerUrl(n)))),
    Promise.all(keys.map(k => picture(t.uploads[k]))), loadFonts([...Object.values(texts), ...items.map(i => i.text ?? '')]), loadFamilies(families, Object.values(texts)),
  ])
  if (photo && !person) throw new Error('The photo could not be loaded. Check your connection and try again.')
  return { photo, person, bg, logo, brand: t.brand, texts, sticker, photos: new Map(keys.flatMap((k, i) => (photos[i] ? [[k, photos[i]!] as const] : []))), stickers: new Map(names.flatMap((n, i) => (stickers[i] ? [[n, stickers[i]!] as const] : []))) }
}

/** Draws one cover, `width` pixels wide, with the user's changes to it; gives back what is on it, the front one last */
export function drawCover(canvas: HTMLCanvasElement, cover: Cover, style: number, width: number, custom?: Custom): El[] {
  const height = Math.round(width * H / W)
  // (setting a size clears the canvas: only when it changes, so dragging doesn't flicker)
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height }
  const c = canvas.getContext('2d')!
  c.imageSmoothingQuality = 'high'
  const pen = new Pen(c, width / W, cover, custom)
  ;(COVERS[style] ?? COVERS[1])(pen)
  return pen.finish()
}

/** The picture to save: 1080 x 1920 JPG */
export async function coverFile(cover: Cover, style: number, custom?: Custom): Promise<Blob> {
  const canvas = document.createElement('canvas')
  drawCover(canvas, cover, style, W, custom)
  const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/jpeg', .93))
  canvas.width = canvas.height = 0
  if (!blob) throw new Error('The picture could not be made. Try again.')
  return blob
}
