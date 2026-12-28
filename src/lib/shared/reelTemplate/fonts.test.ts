import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { VIDEO_FONTS } from '../videoFonts'
import { editorFont } from './fonts'
import { REEL_FONTS } from './names'

test('a font goes on a text by the editor\'s name, not its file\'s (Oswald-Bold came out as plain Roboto, 28 Dec)', () => {
  assert.deepEqual(editorFont('Oswald-Bold'), { font: 'Oswald' })
  assert.deepEqual(editorFont('Merriweather-BoldItalic'), { font: 'Playfair Display', italic: true })
  assert.deepEqual(editorFont('NotoSansTelugu-Bold'), { font: 'noto-sans-telugu' })
})
test('every font a template may name is one the editor offers', () => {
  const known = JSON.stringify(VIDEO_FONTS)
  for (const f of REEL_FONTS) { const { font } = editorFont(f); if (!font.startsWith('noto-sans-')) assert.ok(known.includes(`"${font}"`), `${f} -> ${font}`) }
})
const render = new URL('../../../../../worker/src/python/render.py', `file:///${__filename.replace(/\\/g, '/')}`)
test('and one the export draws, where the worker is beside us', { skip: !existsSync(render) }, () => {
  const py = readFileSync(render, 'utf8')
  for (const f of REEL_FONTS) assert.match(py, new RegExp(`"${editorFont(f).font}":\\s+"\\w+-\\w+\\.ttf"`), f)
})
