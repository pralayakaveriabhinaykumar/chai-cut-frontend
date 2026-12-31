'use client'

import { enhanceTable, enhanceTables, ENHANCE_N, gradeIsOn, gradeTable, holds, lookAt, sharpenAt, shotAt, steadyAt, TABLE_N, type ClipLook, type Grade, type LookRead } from '@/lib/shared/look'
import { useLookStore } from './store'

/**
 * The look on the preview's picture: each frame through the same tables the export uses (lib/shared/look.ts), by the graphics card, before
 * the preview frames it. The steps and their order are the export's (worker python/look_draw.py): held still → sharpened → enhanced → graded.
 * (Grain is taken out in the export only: the editing copy hardly has any.)
 */

const VERT = `#version 300 es
in vec2 p; out vec2 uv; void main() { uv = vec2(p.x, 1. - p.y); gl_Position = vec4(p * 2. - 1., 0., 1.); }`
const FRAG = `#version 300 es
precision highp float; precision highp sampler3D;
in vec2 uv; out vec4 o; uniform sampler2D pic; uniform sampler3D ta, tb; uniform vec2 size; uniform vec4 move; uniform float sharp; uniform vec2 n; 
vec3 at(vec2 u) { return texture(pic, u).rgb; }
float y(vec2 u) { return dot(at(u), vec3(.2126, .7152, .0722)); }
vec3 table(sampler3D t, float k, vec3 c) { return texture(t, (clamp(c, 0., 1.) * (k - 1.) + .5) / k).rgb; }
void main() {
  vec2 u = uv;
  if (move.x > 0.) { vec2 q = (uv - .5) * size / move.x - move.yz * size; float s = sin(-move.w), c = cos(-move.w); u = .5 + vec2(c * q.x - s * q.y, s * q.x + c * q.y) / size; }
  vec3 v = at(u);
  if (sharp > 0.) {
    float k[5] = float[5](1., 4., 6., 4., 1.), b = 0.;
    for (int i = 0; i < 5; i++) for (int j = 0; j < 5; j++) b += k[i] * k[j] / 256. * y(u + vec2(float(i - 2), float(j - 2)) / size);
    v += sharp * (y(u) - b);
  }
  if (n.x > 0.) v = table(ta, n.x, v);
  if (n.y > 0.) v = table(tb, n.y, v);
  o = vec4(v, 1.);
}`

type GL = WebGL2RenderingContext
let gl: GL | null | undefined
let at: Record<string, WebGLUniformLocation | null> = {}
let pic: WebGLTexture | null = null
/** Tables on the card, by what they do; the oldest go */
const tables = new Map<string, { tex: WebGLTexture; n: number }>()
let drawn = '', drawnIn: unknown = null

function start(): GL | null {
  if (gl !== undefined) return gl
  const c = document.createElement('canvas')
  gl = c.getContext('webgl2', { alpha: false, preserveDrawingBuffer: true, premultipliedAlpha: false })
  if (!gl) { console.error('[look] the preview cannot draw looks here: no WebGL2'); return null }
  // (the card was taken away, a phone woken up: started again at the next frame)
  c.addEventListener('webglcontextlost', () => { gl = undefined; tables.clear(); drawn = '' }, { once: true })
  const g = gl, prog = g.createProgram()!
  for (const [kind, src] of [[g.VERTEX_SHADER, VERT], [g.FRAGMENT_SHADER, FRAG]] as const) { const s = g.createShader(kind)!; g.shaderSource(s, src); g.compileShader(s); g.attachShader(prog, s) }
  g.linkProgram(prog)
  if (!g.getProgramParameter(prog, g.LINK_STATUS)) { console.error('[look] the preview cannot draw looks here:', g.getProgramInfoLog(prog)); return (gl = null) }
  g.useProgram(prog)
  g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer()); g.bufferData(g.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), g.STATIC_DRAW)
  const p = g.getAttribLocation(prog, 'p'); g.enableVertexAttribArray(p); g.vertexAttribPointer(p, 2, g.FLOAT, false, 0, 0)
  at = Object.fromEntries(['pic', 'ta', 'tb', 'size', 'move', 'sharp', 'n'].map(k => [k, g.getUniformLocation(prog, k)]))
  pic = g.createTexture(); g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, pic)
  for (const [k, v] of [[g.TEXTURE_MIN_FILTER, g.LINEAR], [g.TEXTURE_MAG_FILTER, g.LINEAR], [g.TEXTURE_WRAP_S, g.MIRRORED_REPEAT], [g.TEXTURE_WRAP_T, g.MIRRORED_REPEAT]]) g.texParameteri(g.TEXTURE_2D, k, v)
  g.uniform1i(at.pic, 0); g.uniform1i(at.ta, 1); g.uniform1i(at.tb, 2)
  return g
}
/** Whether this browser can show looks on the preview at all */
export const canDrawLooks = () => typeof document !== 'undefined' && !!start()

function table(g: GL, unit: number, key: string, n: number, make: () => Float32Array): number {
  let t = tables.get(key)
  g.activeTexture(g.TEXTURE0 + unit)
  if (!t) {
    const rgb = make(), px = new Float32Array(n * n * n * 4)
    for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) { px[j] = rgb[i]; px[j + 1] = rgb[i + 1]; px[j + 2] = rgb[i + 2]; px[j + 3] = 1 }
    t = { tex: g.createTexture()!, n }
    g.bindTexture(g.TEXTURE_3D, t.tex)
    g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, false)
    g.texImage3D(g.TEXTURE_3D, 0, g.RGBA16F, n, n, n, 0, g.RGBA, g.FLOAT, px)
    for (const [k, v] of [[g.TEXTURE_MIN_FILTER, g.LINEAR], [g.TEXTURE_MAG_FILTER, g.LINEAR], [g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE], [g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE], [g.TEXTURE_WRAP_R, g.CLAMP_TO_EDGE]]) g.texParameteri(g.TEXTURE_3D, k, v)
    tables.set(key, t)
    if (tables.size > 40) { const [old, o] = tables.entries().next().value!; g.deleteTexture(o.tex); tables.delete(old) }
  } else g.bindTexture(g.TEXTURE_3D, t.tex)
  return n
}

/** The moment (ms of the source) of the frame an element shows, when the preview knows it better than currentTime does */
const shownAt = new WeakMap<object, number>()
export const setShownAt = (el: object, ms: number) => { shownAt.set(el, ms) }

/** Drawing failed (the footage is shown as filmed): the panels say so, and it is written down once. false: it draws again */
function broken(e: unknown | false) {
  if (useLookStore.getState().broken === (e !== false)) return
  if (e !== false) console.error('[look] this video could not be drawn with its look on the preview:', e)
  useLookStore.setState({ broken: e !== false })
}

let serial = 0
const names = new WeakMap<object, number>()
const idOf = (o: object) => { let id = names.get(o); if (id === undefined) { id = ++serial; names.set(o, id) } return id }

/**
 * A video's picture with the clip's look on it, as big as the video: draw it at once (the next call draws over it). The video itself when
 * there is nothing to do. `main`: it is the clip's own video (its shots, at its times); otherwise footage added to the clip, which takes the
 * whole clip's grade only. Graphics and photos are never sent here
 */
export function looked<T extends HTMLVideoElement>(el: T, main: boolean): T | HTMLCanvasElement {
  const { look, read, before } = useLookStore.getState()
  if (!look || before || !el.videoWidth || el.readyState < 2) return el
  return drawLook(el, el.videoWidth, el.videoHeight, look, read, main ? shownAt.get(el) ?? el.currentTime * 1000 : null, `${el.currentTime}`) ?? el
}

/** …of any picture at a moment `ms` of the source (null: added footage). `still`: what makes this picture this one (drawn once) */
export function drawLook(src: TexImageSource & object, w: number, h: number, look: ClipLook, read: LookRead | null, ms: number | null, still: string): HTMLCanvasElement | null {
  const here: { enhance: ClipLook['enhance']; grade: Grade | null } = ms === null ? { enhance: null, grade: look.grade } : lookAt(look, ms)
  const shot = here.enhance && ms !== null ? shotAt(read, ms) : null, kind = shot && read ? read.kinds[shot.kind] : null
  const e = here.enhance, move = shot && e && ms !== null && holds(shot, e) ? steadyAt(shot, ms) : null, sharp = kind && e ? sharpenAt(kind, e) : 0
  const laid = kind && e ? enhanceTables(read!, kind, e) : []
  const own = laid.length ? { key: `e${idOf(read!)}|${shot!.kind}|${JSON.stringify(e)}`, make: () => enhanceTable(laid, e!.strength) } : null
  const grade = gradeIsOn(here.grade) ? here.grade : null
  if (!own && !grade && !move && !sharp) return null
  const g = start()
  if (!g || g.isContextLost()) return null
  const c = g.canvas as HTMLCanvasElement
  const gk = grade ? `g${JSON.stringify(grade)}` : ''
  const key = `${idOf(src)}|${still}|${w}x${h}|${own?.key ?? ''}|${gk}|${sharp}|${move ? `${move.x},${move.y},${move.turn},${move.zoom}` : ''}`
  // (a split, or the two views of the editor, show one frame twice: drawn once. A playing video's frame can be new at the same time: only
  // within one frame of the page, or when paused)
  const page = document.timeline?.currentTime ?? null
  if (key === drawn && ((src as HTMLVideoElement).paused !== false || (page !== null && page === drawnIn))) return c
  try {
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; g.viewport(0, 0, w, h) }
    const na = own ? table(g, 1, own.key, ENHANCE_N, own.make) : 0, nb = grade ? table(g, 2, gk, TABLE_N, () => gradeTable(grade)) : 0
    g.activeTexture(g.TEXTURE0); g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, false)
    g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, src)
    g.uniform2f(at.size, w, h); g.uniform2f(at.n, na, nb); g.uniform1f(at.sharp, sharp)
    g.uniform4f(at.move, move?.zoom ?? 0, move?.x ?? 0, move?.y ?? 0, move?.turn ?? 0)
    g.drawArrays(g.TRIANGLE_STRIP, 0, 4)
    drawn = key; drawnIn = page
    broken(false)
    return c
  } catch (e) { broken(e ?? 'unknown'); return null }   // (its pixels cannot be read: shown as filmed)
}
