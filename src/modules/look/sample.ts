'use client'

import { enhanceTable, enhanceTables, ENHANCE_N, gradeTable, lab, lookAt, shotAt, through, type ClipLook, type LookRead } from '@/lib/shared/look'

/** A small picture to measure or to show a look on */
export interface Pic { data: Uint8ClampedArray; w: number; h: number; ms: number }

const wait = (el: HTMLElement, ev: string, ms: number) => new Promise<boolean>(r => {
  const done = (ok: boolean) => { el.removeEventListener(ev, yes); el.removeEventListener('error', no); clearTimeout(t); r(ok) }
  const yes = () => done(true), no = () => done(false), t = setTimeout(no, ms)
  el.addEventListener(ev, yes); el.addEventListener('error', no)
})
function small(src: CanvasImageSource, w0: number, h0: number, ms: number, side: number): Pic {
  const k = side / Math.max(w0, h0), w = Math.max(1, Math.round(w0 * k)), h = Math.max(1, Math.round(h0 * k)), c = document.createElement('canvas')
  c.width = w; c.height = h
  const g = c.getContext('2d', { willReadFrequently: true })!
  g.drawImage(src, 0, 0, w, h)
  return { data: g.getImageData(0, 0, w, h).data, w, h, ms }
}
/** What an element shows now; null: nothing yet, or its pixels cannot be read */
export function picOf(v: HTMLVideoElement | null, side = 128): Pic | null {
  try { return v && v.readyState >= 2 && v.videoWidth ? small(v, v.videoWidth, v.videoHeight, v.currentTime * 1000, side) : null } catch { return null }
}
/** Pictures of a video at some moments (s), read with a player of its own */
export async function picsOf(url: string, times: (len: number) => number[]): Promise<Pic[]> {
  const v = document.createElement('video')
  v.crossOrigin = 'anonymous'; v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url
  try {
    if (v.readyState < 1 && !(await wait(v, 'loadedmetadata', 20_000))) return []
    const out: Pic[] = []
    for (const t of times(v.duration)) {
      v.currentTime = Math.max(0, Math.min(t, v.duration - 0.05))
      if (!(await wait(v, 'seeked', 10_000))) continue
      const p = picOf(v); if (p) out.push(p)
    }
    return out
  } finally { v.removeAttribute('src'); v.load() }
}
/** Pictures of a file the creator picked (read here, never uploaded): a photo, or a few moments of a video */
export async function picsOfFile(f: File): Promise<Pic[]> {
  const url = URL.createObjectURL(f)
  try {
    if (f.type.startsWith('video/')) return await picsOf(url, d => [0.15, 0.4, 0.65, 0.9].map(k => d * k))
    const img = new Image(); img.src = url
    await img.decode()
    return [small(img, img.naturalWidth, img.naturalHeight, 0, 128)]
  } catch { return [] } finally { URL.revokeObjectURL(url) }
}
/** Pictures with the clip's enhancement on them: a grade goes on what that leaves */
export function enhanced(pics: Pic[], look: ClipLook | null, read: LookRead | null): Pic[] {
  if (!look || !read) return pics
  return pics.map(p => {
    const e = lookAt(look, p.ms).enhance, s = e && shotAt(read, p.ms), t = s ? enhanceTables(read, read.kinds[s.kind], e) : []
    return e && t.length ? { ...p, data: recolour(p.data, enhanceTable(t, e.strength), ENHANCE_N) } : p
  })
}
export function recolour(d: Uint8ClampedArray, t: Float32Array, n: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(d.length)
  for (let i = 0; i < d.length; i += 4) {
    const c = through(t, n, [d[i] / 255, d[i + 1] / 255, d[i + 2] / 255])
    out[i] = c[0] * 255; out[i + 1] = c[1] * 255; out[i + 2] = c[2] * 255; out[i + 3] = 255
  }
  return out
}
/** How far apart two versions of one picture are: mean ΔE */
export function apart(a: Pick<Pic, 'data'>, b: Pick<Pic, 'data'>): number {
  let sum = 0, n = 0
  for (let i = 0; i < a.data.length; i += 28) { const x = lab([a.data[i] / 255, a.data[i + 1] / 255, a.data[i + 2] / 255]), y = lab([b.data[i] / 255, b.data[i + 1] / 255, b.data[i + 2] / 255]); sum += Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); n++ }
  return n ? sum / n : 0
}
/** Two looks further apart than this on a picture (mean ΔE) are seen as two looks */
const APART = 5
/** Of some looks, the first two that come out almost the same on this picture; null: all of them differ */
export function almostSame(pic: Pick<Pic, 'data'>, looks: string[]): [string, string] | null {
  const seen = looks.map(look => { const d = recolour(pic.data, gradeTable({ look, strength: 100 }, 17), 17), out: number[][] = []; for (let i = 0; i < d.length; i += 28) out.push(lab([d[i] / 255, d[i + 1] / 255, d[i + 2] / 255])); return out })
  for (let i = 0; i < looks.length; i++) for (let j = i + 1; j < looks.length; j++) {
    if (seen[i].reduce((x, c, k) => x + Math.hypot(c[0] - seen[j][k][0], c[1] - seen[j][k][1], c[2] - seen[j][k][2]), 0) / seen[i].length < APART) return [looks[i], looks[j]]
  }
  return null
}
