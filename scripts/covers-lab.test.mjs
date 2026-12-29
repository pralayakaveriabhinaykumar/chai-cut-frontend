// The covers drawn into a folder that already has some: only the new ones are left; a clip named with a % is drawn too.
// Needs esbuild (ESBUILD, see covers-lab.mjs) and Chrome: node --test scripts/covers-lab.test.mjs
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url)), chrome = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
// (a 1 x 1 white JPG)
const JPG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=', 'base64')

test('old covers go only when new ones are drawn; odd clip names do not stop the rest', { skip: process.env.ESBUILD && existsSync(chrome) ? false : 'needs ESBUILD and Chrome' }, () => {
  const lab = mkdtempSync(join(tmpdir(), 'lab-'))
  const clip = (name, paint) => {
    mkdirSync(join(lab, name)); writeFileSync(join(lab, name, 'pic.jpg'), JPG); writeFileSync(join(lab, name, 'final-07-L1.jpg'), 'old')
    writeFileSync(join(lab, name, 'result.json'), JSON.stringify({ plan: { tone: 'calm', text: { top: '', key: 'Hi', bottom: '' }, question: null, number: null, topic: '', label: '', strip: '', stickers: [], designs: [{ name: 'x', people: [], back: { colors: ['#222222', '#111111'] }, paint }] } }))
  }
  const paint = { key: 'a/pic.jpg', layout: 'L1', rows: [{ words: [{ t: 'Hi', c: '#ffffff' }], size: 'big', font: 'Anton' }], holder: 'none', holderColor: '#000000', edge: '#000000', tilt: 0, zone: { cx: 50, cy: 30, w: 80, h: 20 }, surface: null, who: [], idea: '' }
  clip('100% real #1', paint); clip('plain', paint); clip('no-picture', { ...paint, key: 'a/gone.jpg' })
  execFileSync(process.execPath, [join(here, 'covers-lab.mjs'), lab], { stdio: 'pipe', timeout: 120_000 })
  const finals = name => readdirSync(join(lab, name)).filter(f => f.startsWith('final-'))
  for (const name of ['100% real #1', 'plain']) { assert.deepEqual(finals(name), ['final-00-L1.jpg']); assert.equal(readFileSync(join(lab, name, 'final-00-L1.jpg'))[0], 0xff) }
  assert.deepEqual(finals('no-picture'), ['final-07-L1.jpg'])
})
