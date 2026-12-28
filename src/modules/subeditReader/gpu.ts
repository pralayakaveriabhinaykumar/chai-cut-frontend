/**
 * Sub-edit's reader on the device, stage 6: picture.ts toBgr and hdr.ts hlgToSdr on the graphics chip (WebGL2),
 * the same maths in shaders (the JavaScript versions stay the reference: the lab checks this against them).
 * Each decoded frame: its planes uploaded as textures; for HLG video two passes at the frame's own size (the
 * conversion, then the colour planes halved again); then one pass at the reading size that scales (swscale's
 * triangle taps, worked out in the shader as picture.ts filterTaps does) and turns YUV into BGR; read back.
 * Works in a Web Worker on an OffscreenCanvas.
 */
import type { Yuv420 } from './picture'

const VERT = `#version 300 es
in vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }`

// The triangle taps of picture.ts filterTaps, for one output index; `size` taps from `first`
const TAPS = `
float tapW(float k, float first, float centre, float hw) { return max(0.0, 1.0 - abs(first + k - centre) / hw); }
`

const MAIN = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
uniform sampler2D Y; uniform sampler2D U; uniform sampler2D V;
uniform float yScale;                 // 255 for 8-bit planes, 1 for planes already in levels
uniform ivec2 srcY; uniform ivec2 srcC; uniform ivec2 dst; uniform ivec2 dstC; uniform int shared;
uniform vec4 m;                       // r from v, g from u, g from v, b from u
out vec4 o;
${TAPS}
float scaled(sampler2D t, ivec2 src, ivec2 dsz, ivec2 at, float k255) {
  vec2 scale = vec2(src) / vec2(dsz);
  vec2 half_ = max(vec2(1.0), scale);
  vec2 centre = (vec2(at) + 0.5) * scale - 0.5;
  vec2 first = floor(centre - half_) + 1.0;
  ivec2 size = ivec2(ceil(half_)) * 2 + 1;
  float sx = 0.0, sy = 0.0;
  for (int k = 0; k < 64; k++) { if (k >= size.x) break; sx += tapW(float(k), first.x, centre.x, half_.x); }
  for (int k = 0; k < 64; k++) { if (k >= size.y) break; sy += tapW(float(k), first.y, centre.y, half_.y); }
  float acc = 0.0;
  for (int j = 0; j < 64; j++) {
    if (j >= size.y) break;
    float wy = tapW(float(j), first.y, centre.y, half_.y) / sy;
    if (wy == 0.0) continue;
    int yy = clamp(int(first.y) + j, 0, src.y - 1);
    float row = 0.0;
    for (int i = 0; i < 64; i++) {
      if (i >= size.x) break;
      float wx = tapW(float(i), first.x, centre.x, half_.x) / sx;
      if (wx == 0.0) continue;
      int xx = clamp(int(first.x) + i, 0, src.x - 1);
      row += wx * texelFetch(t, ivec2(xx, yy), 0).r * k255;
    }
    acc += wy * row;
  }
  return acc;
}
float r8(float v) { return clamp(floor(v + 0.5), 0.0, 255.0); }
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  float y = (scaled(Y, srcY, dst, at, yScale) - 16.0) * (255.0 / 219.0);
  ivec2 c = ivec2(at.x >> 1, shared == 1 ? at.y >> 1 : at.y);
  float u = (scaled(U, srcC, dstC, c, yScale) - 128.0) * (255.0 / 224.0);
  float v = (scaled(V, srcC, dstC, c, yScale) - 128.0) * (255.0 / 224.0);
  // BGR in the first three bytes (read back in that order)
  o = vec4(r8(y + m.w * u), r8(y + m.y * u + m.z * v), r8(y + m.x * v), 255.0) / 255.0;
}`

const HDR1 = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
uniform sampler2D Y; uniform sampler2D U; uniform sampler2D V; uniform ivec2 src; uniform ivec2 srcC; uniform float gamma; uniform float gain;
out vec4 o;
const float A = 0.17883277, B = 0.28466892, C = 0.55991073;
float lin(float e) { if (e <= 0.0) return 0.0; return e <= 0.5 ? e * e / 3.0 : (exp((e - C) / A) + B) / 12.0; }
float light(float e) { float l = lin(e); return l <= 0.0 ? 0.0 : gain * pow(l, gamma); }
float curve(float x) { return x <= 0.0 ? 0.0 : pow(x, 1.0 / 2.4); }
float up(sampler2D p, ivec2 at) {
  float fy = clamp((float(at.y) - 0.5) / 2.0, 0.0, float(srcC.y - 1));
  int y0 = int(floor(fy)); int y1 = min(srcC.y - 1, y0 + 1); float wy = fy - float(y0);
  float fx = min(float(srcC.x - 1), float(at.x) / 2.0);
  int x0 = int(floor(fx)); int x1 = min(srcC.x - 1, x0 + 1); float wx = fx - float(x0);
  float a = texelFetch(p, ivec2(x0, y0), 0).r * (1.0 - wx) + texelFetch(p, ivec2(x1, y0), 0).r * wx;
  float b = texelFetch(p, ivec2(x0, y1), 0).r * (1.0 - wx) + texelFetch(p, ivec2(x1, y1), 0).r * wx;
  return ((a * (1.0 - wy) + b * wy) * 255.0 - 128.0) / 224.0;
}
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  float Yp = (texelFetch(Y, at, 0).r * 255.0 - 16.0) / 219.0;
  float Cb = up(U, at), Cr = up(V, at);
  const float kr = 0.2627, kb = 0.0593; float kg = 1.0 - kr - kb;
  float R1 = Yp + 2.0 * (1.0 - kr) * Cr, G1 = Yp - 2.0 * (1.0 - kb) * kb / kg * Cb - 2.0 * (1.0 - kr) * kr / kg * Cr, B1 = Yp + 2.0 * (1.0 - kb) * Cb;
  float R = light(R1), G = light(G1), Bl = light(B1);
  float r = curve(min(2.0, 1.6604910021 * R - 0.5876411388 * G - 0.0728498633 * Bl));
  float g = curve(min(2.0, -0.1245504745 * R + 1.1328998971 * G - 0.0083494226 * Bl));
  float b = curve(min(2.0, -0.0181507634 * R - 0.1005788980 * G + 1.1187296614 * Bl));
  float Y7 = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  o = vec4(clamp(floor(16.0 + 219.0 * Y7 + 0.5), 0.0, 255.0), (b - Y7) / (2.0 * (1.0 - 0.0722)), (r - Y7) / (2.0 * (1.0 - 0.2126)), 1.0);
}`

const HDR2 = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
uniform sampler2D F; uniform ivec2 src; uniform int chan;
out vec4 o;
float at(int x, int y) { vec4 t = texelFetch(F, ivec2(clamp(x, 0, src.x - 1), clamp(y, 0, src.y - 1)), 0); return chan == 1 ? t.g : t.b; }
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  int x = 2 * c.x, y = 2 * c.y;
  float rw[4] = float[4](1.0, 3.0, 3.0, 1.0);
  float acc = 0.0;
  for (int r = 0; r < 4; r++) { int yy = y - 1 + r; acc += rw[r] * (at(x - 1, yy) + 2.0 * at(x, yy) + at(x + 1, yy)); }
  o = vec4(clamp(floor(128.0 + 224.0 * acc / 32.0 + 0.5), 0.0, 255.0), 0.0, 0.0, 1.0);
}`

const MATRIX: Record<string, [number, number, number, number]> = {
  bt709: [1.5748, -0.187324, -0.468124, 1.8556], bt601: [1.402, -0.344136, -0.714136, 1.772], bt2020: [1.4746, -0.164553, -0.571353, 1.8814],
}

export class GpuPicture {
  private gl: WebGL2RenderingContext
  private main: WebGLProgram
  private hdr1: WebGLProgram
  private hdr2: WebGLProgram
  private tex: Record<string, WebGLTexture> = {}
  private fbs: Record<string, { fb: WebGLFramebuffer; tex: WebGLTexture; w: number; h: number; float: boolean }> = {}

  /** Why the last create() gave null */
  static lastError = ''

  /** Null when the device has no WebGL2 with float targets (the reader then uses the JavaScript versions) */
  static create(): GpuPicture | null {
    try {
      const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1) : (document.createElement('canvas') as unknown as OffscreenCanvas)
      const gl = canvas.getContext('webgl2', { antialias: false, depth: false, preserveDrawingBuffer: false }) as WebGL2RenderingContext | null
      if (!gl || !gl.getExtension('EXT_color_buffer_float')) return null
      return new GpuPicture(gl)
    } catch (e) {
      GpuPicture.lastError = String(e)
      return null
    }
  }

  private constructor(gl: WebGL2RenderingContext) {
    this.gl = gl
    this.main = this.program(MAIN)
    this.hdr1 = this.program(HDR1)
    this.hdr2 = this.program(HDR2)
    const buf = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buf)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.pixelStorei(gl.PACK_ALIGNMENT, 1)
  }

  private program(fs: string): WebGLProgram {
    const gl = this.gl
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!
      gl.shaderSource(s, src)
      gl.compileShader(s)
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('shader: ' + gl.getShaderInfoLog(s))
      return s
    }
    const p = gl.createProgram()!
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VERT))
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs))
    gl.bindAttribLocation(p, 0, 'p')
    gl.linkProgram(p)
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('program: ' + gl.getProgramInfoLog(p))
    return p
  }

  private plane(name: string, data: Uint8Array, w: number, h: number, stride: number): WebGLTexture {
    const gl = this.gl
    if (!this.tex[name]) this.tex[name] = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, this.tex[name])
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, stride)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, data)
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0)
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST)
    return this.tex[name]
  }

  private target(name: string, w: number, h: number, float: boolean) {
    const gl = this.gl
    let t = this.fbs[name]
    if (!t || t.w !== w || t.h !== h || t.float !== float) {
      if (t) { gl.deleteFramebuffer(t.fb); gl.deleteTexture(t.tex) }
      const tex = gl.createTexture()!
      gl.bindTexture(gl.TEXTURE_2D, tex)
      gl.texImage2D(gl.TEXTURE_2D, 0, float ? gl.RGBA32F : gl.RGBA8, w, h, 0, gl.RGBA, float ? gl.FLOAT : gl.UNSIGNED_BYTE, null)
      for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST)
      const fb = gl.createFramebuffer()!
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
      t = this.fbs[name] = { fb, tex, w, h, float }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb)
    gl.viewport(0, 0, w, h)
    return t
  }

  private draw(p: WebGLProgram, textures: Array<[string, WebGLTexture]>, set: (u: (n: string) => WebGLUniformLocation | null) => void) {
    const gl = this.gl
    gl.useProgram(p)
    textures.forEach(([n, t], i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(gl.getUniformLocation(p, n), i) })
    set(n => gl.getUniformLocation(p, n))
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  }

  /** picture.ts toBgr (after hdr.ts hlgToSdr when `hlg`): the frame at dw × dh as BGR bytes */
  toBgr(f: Yuv420, dw: number, dh: number, hlg: boolean): Uint8Array {
    const gl = this.gl
    const W = f.width, H = f.height, cw = (W + 1) >> 1, ch = (H + 1) >> 1
    let y: WebGLTexture = this.plane('y', f.y, W, H, f.yStride)
    let u: WebGLTexture = this.plane('u', f.u, cw, ch, f.uvStride)
    let v: WebGLTexture = this.plane('v', f.v, cw, ch, f.uvStride)
    let yScale = 255
    let matrix = f.matrix ?? 'bt709'
    if (hlg) {
      const t1 = this.target('hdr1', W, H, true)
      this.draw(this.hdr1, [['Y', y], ['U', u], ['V', v]], g => {
        gl.uniform2i(g('src'), W, H); gl.uniform2i(g('srcC'), cw, ch); gl.uniform1f(g('gamma'), 1.2); gl.uniform1f(g('gain'), 10)
      })
      const tu = this.target('hdrU', cw, ch, true)
      this.draw(this.hdr2, [['F', t1.tex]], g => { gl.uniform2i(g('src'), W, H); gl.uniform1i(g('chan'), 1) })
      const tv = this.target('hdrV', cw, ch, true)
      this.draw(this.hdr2, [['F', t1.tex]], g => { gl.uniform2i(g('src'), W, H); gl.uniform1i(g('chan'), 2) })
      y = t1.tex; u = tu.tex; v = tv.tex
      yScale = 1
      matrix = 'bt709'
    }
    const shared = dw === W && dh === H
    const dcw = (dw + 1) >> 1, dch = shared ? (dh + 1) >> 1 : dh
    this.target('out', dw, dh, false)
    this.draw(this.main, [['Y', y], ['U', u], ['V', v]], g => {
      gl.uniform1f(g('yScale'), yScale)
      gl.uniform2i(g('srcY'), W, H); gl.uniform2i(g('srcC'), cw, ch); gl.uniform2i(g('dst'), dw, dh); gl.uniform2i(g('dstC'), dcw, dch)
      gl.uniform1i(g('shared'), shared ? 1 : 0)
      gl.uniform4f(g('m'), ...MATRIX[matrix])
    })
    const rgba = new Uint8Array(dw * dh * 4)
    gl.readPixels(0, 0, dw, dh, gl.RGBA, gl.UNSIGNED_BYTE, rgba)
    // (read back bottom-up? no: gl_FragCoord rows follow the texture rows, so row 0 is the picture's top)
    const out = new Uint8Array(dw * dh * 3)
    for (let i = 0, j = 0; i < out.length; i += 3, j += 4) { out[i] = rgba[j]; out[i + 1] = rgba[j + 1]; out[i + 2] = rgba[j + 2] }
    return out
  }
}
