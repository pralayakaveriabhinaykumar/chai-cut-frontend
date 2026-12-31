// A draw that fails is told and written down. Run: npx tsx --test src/modules/look/draw.test.ts
import assert from 'node:assert/strict'
import { test } from 'node:test'

let refuse = true
const gl = new Proxy({}, { get: (_, k) => k === 'canvas' ? { width: 1, height: 1 } : k === 'isContextLost' ? () => false : k === 'getAttribLocation' ? () => 0
  : k === 'getProgramParameter' ? () => true : k === 'texImage2D' ? () => { if (refuse) throw new Error('its pixels cannot be read') } : /^[A-Z0-9_]+$/.test(String(k)) ? 1 : () => ({}) })
;(globalThis as { document?: unknown }).document = { createElement: () => ({ getContext: () => gl, addEventListener() {} }) }

test('a picture that cannot be drawn: said in the panel, logged once, and taken back when it draws again', async () => {
  const { drawLook } = await import('./draw'), { useLookStore } = await import('./store')
  const said: unknown[][] = [], was = console.error; console.error = (...a: unknown[]) => { said.push(a) }
  const look = { enhance: null, grade: { look: 'cinema', strength: 100 }, parts: [] }, draw = (n: string) => drawLook({} as never, 4, 4, look, null, 0, n)
  try {
    assert.equal(draw('a'), null); assert.equal(draw('b'), null)
    assert.equal(useLookStore.getState().broken, true)
    assert.equal(said.length, 1); assert.match(String(said[0][0]), /\[look\]/)
    refuse = false; assert.ok(draw('c')); assert.equal(useLookStore.getState().broken, false)
  } finally { console.error = was }
})
