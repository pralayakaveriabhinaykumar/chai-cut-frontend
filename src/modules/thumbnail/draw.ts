import { loadFonts } from './fonts'
import { H, Pen, W, type Cover } from './pen'
import { COVERS } from './styles'
import { textsOf, type ThumbChoice, type ThumbReady } from './types'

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
export async function loadCover(t: ThumbReady, choice: ThumbChoice | null): Promise<Cover> {
  const photo = t.photos[Math.min(choice?.photo ?? 0, t.photos.length - 1)] ?? null
  const texts = textsOf(t.plan, choice, t.brand)
  const sticker = choice?.sticker === 'none' ? null : choice?.sticker ?? t.plan.stickers[0] ?? null
  const names = [...new Set([...OWN, ...(sticker ? [sticker] : [])])]
  const [person, bg, logo, stickers] = await Promise.all([
    picture(photo?.url), picture(photo?.bg), picture(t.brand?.logo), Promise.all(names.map(n => picture(stickerUrl(n)))), loadFonts(Object.values(texts)),
  ])
  if (photo && !person) throw new Error('The photo could not be loaded. Check your connection and try again.')
  return { photo, person, bg, logo, brand: t.brand, texts, sticker, stickers: new Map(names.flatMap((n, i) => (stickers[i] ? [[n, stickers[i]!] as const] : []))) }
}

/** Draws one cover, `width` pixels wide */
export function drawCover(canvas: HTMLCanvasElement, cover: Cover, style: number, width: number) {
  canvas.width = width
  canvas.height = Math.round(width * H / W)
  const c = canvas.getContext('2d')!
  c.imageSmoothingQuality = 'high'
  ;(COVERS[style] ?? COVERS[1])(new Pen(c, width / W, cover))
}

/** The picture to save: 1080 x 1920 JPG */
export async function coverFile(cover: Cover, style: number): Promise<Blob> {
  const canvas = document.createElement('canvas')
  drawCover(canvas, cover, style, W)
  const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/jpeg', .93))
  canvas.width = canvas.height = 0
  if (!blob) throw new Error('The picture could not be made. Try again.')
  return blob
}
