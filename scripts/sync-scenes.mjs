#!/usr/bin/env node
/**
 * The pro edit's motion-graphics renderer, copied from the worker (chai-cut-backend: src/scripts/multitake/scenes/)
 * into public/scenes/ — the editor runs this same page live over its preview (components/editor/GraphicFrame.tsx), so
 * a graphic looks in the editor exactly as the export draws it. Run it whenever the worker's scenes.html changes:
 *
 *   node scripts/sync-scenes.mjs <path to the worker repo>
 *
 * Copies scenes.html and vendor/, the fonts it reads into public/caption-fonts/ (only ones not there yet; stops when a
 * font of the same name differs — a caption would change), and writes public/scenes/version.json: the hash of the part that draws,
 * which every graphic also carries (overlays.graphic.renderer) — the editor warns when the two differ.
 */
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const worker = process.argv[2]
if (!worker) { console.error('usage: node scripts/sync-scenes.mjs <worker repo>'); process.exit(2) }
const site = join(dirname(fileURLToPath(import.meta.url)), '..')
const from = join(worker, 'src/scripts/multitake/scenes')
const fonts = join(worker, 'src/python/fonts')
const to = join(site, 'public/scenes')
const fontsTo = join(site, 'public/caption-fonts')

const same = (a, b) => existsSync(b) && readFileSync(a).equals(readFileSync(b))
function copyTree(src, dst, onlyNew = false) {
  mkdirSync(dst, { recursive: true })
  let n = 0
  for (const f of readdirSync(src)) {
    const a = join(src, f), b = join(dst, f)
    if (statSync(a).isDirectory()) { n += copyTree(a, b, onlyNew); continue }
    if (onlyNew && existsSync(b)) {
      if (!same(a, b)) { console.error(`✗ ${b} differs from the worker's ${a}: not overwritten (captions use it) — sort it out first`); process.exit(1) }
      continue
    }
    if (!same(a, b)) { copyFileSync(a, b); n++ }
  }
  return n
}

mkdirSync(to, { recursive: true })
copyFileSync(join(from, 'scenes.html'), join(to, 'scenes.html'))
// (the pro edit's looks: colours, fonts, shape, motion — the editor's Effects & styles offers them)
copyFileSync(join(worker, 'src/scripts/multitake/looks.json'), join(to, 'looks.json'))
const vendor = copyTree(join(from, 'vendor'), join(to, 'vendor'))
const added = copyTree(fonts, fontsTo, true)
// (the part that draws: up to the editor's bridge — the worker's pro_edit_clip.ts drawingHash hashes the same)
const page = readFileSync(join(to, 'scenes.html'), 'utf8')
const cut = page.indexOf("// ── the editor's live preview")
const renderer = createHash('sha256').update(cut >= 0 ? page.slice(0, cut) : page).digest('hex').slice(0, 16)
writeFileSync(join(to, 'version.json'), JSON.stringify({ renderer, synced_at: new Date().toISOString() }, null, 1) + '\n')
console.log(`✓ scenes.html (renderer ${renderer}), ${vendor} vendor file(s), ${added} font(s) added`)
