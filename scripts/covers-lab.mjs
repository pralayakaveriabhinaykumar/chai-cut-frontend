// Draws the covers the worker's covers-lab made (shortcut-b src/scripts/covers-lab.ts) with the website's own drawing code
// (src/modules/thumbnail/draw.ts, the same as the download button's file), in Chrome, one JPG each.
//
//   ESBUILD=<a folder whose node_modules has esbuild> [CHROME=…chrome.exe] node scripts/covers-lab.mjs <lab out folder>
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const web = join(dirname(fileURLToPath(import.meta.url)), '..'), lab = process.argv[2]
if (!lab) { console.error('covers-lab.mjs <lab out folder>'); process.exit(1) }
const { build } = createRequire(process.env.ESBUILD ? `${process.env.ESBUILD}/package.json` : import.meta.url)('esbuild')
const js = (await build({
  bundle: true, write: false, format: 'iife', tsconfig: join(web, 'tsconfig.json'),
  stdin: { resolveDir: web, loader: 'ts', contents: `
    import { coverFile, loadCover } from './src/modules/thumbnail/draw'
    import { DESIGN_BASE } from './src/modules/thumbnail/types'
    const enc = encodeURIComponent
    const say = (path, body) => fetch(path, { method: 'POST', body })
    ;(async () => {
      for (const clip of await (await fetch('/clips')).json()) {
        try {
          const { plan } = await (await fetch('/lab/' + enc(clip) + '/result.json')).json()
          const at = key => '/lab/' + enc(clip) + '/' + enc(key.split('/').pop())
          for (const d of plan?.designs ?? []) if (d.paint) { d.paint.url = at(d.paint.key); if (d.paint.front) d.paint.front.url = at(d.paint.front.key) }
          const cover = await loadCover({ plan, photos: [], people: [], picks: {}, uploads: {}, brand: null } as never, null)
          for (let i = 0; i < (plan.designs ?? []).length; i++) await say('/save/' + enc(clip) + '/' + String(i).padStart(2, '0') + '-' + (plan.designs[i].paint.layout ?? 'x') + '.jpg', await coverFile(cover, DESIGN_BASE + i))
        } catch (e) { await say('/fail/' + enc(clip), String(e)) }
      }
      await say('/end', '')
    })()` },
})).outputFiles[0].text

const clips = readdirSync(lab).filter(c => existsSync(join(lab, c, 'result.json')))
const inside = (root, path) => { let f; try { f = normalize(join(root, decodeURIComponent(path))) } catch { return null } return f.startsWith(normalize(root) + sep) ? f : null }
let chrome, saved = 0
const cleared = new Set()
const profile = mkdtempSync(join(tmpdir(), 'covers-lab-'))
const server = createServer(async (q, s) => {
  const path = q.url.split('?')[0]
  if (q.method === 'POST') {
    const body = Buffer.concat(await q.toArray())
    if (path.startsWith('/save/')) {
      const f = inside(lab, path.slice(6).replace('/', '/final-'))
      if (f) {
        // (the covers of an earlier drawing go with the first new one: left there, they would be judged as new)
        const dir = dirname(f)
        if (!cleared.has(dir)) { cleared.add(dir); for (const x of readdirSync(dir)) if (/^final-.*\.jpg$/.test(x)) rmSync(join(dir, x)) }
        writeFileSync(f, body); saved++
      }
    }
    else if (path.startsWith('/fail/')) console.error(path.slice(6), body.toString())
    s.end()
    if (path === '/end') { console.log(`${saved} covers drawn for ${clips.length} clips`); chrome.once('exit', () => { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); process.exit(0) }); chrome.kill() }
    return
  }
  if (path === '/') return s.setHeader('content-type', 'text/html').end('<!doctype html><script src="/x.js"></script>')
  if (path === '/x.js') return s.setHeader('content-type', 'text/javascript').end(js)
  if (path === '/clips') return s.end(JSON.stringify(clips))
  const f = path.startsWith('/lab/') ? inside(lab, path.slice(5)) : inside(join(web, 'public'), path.slice(1))
  if (f && existsSync(f)) return s.end(readFileSync(f))
  s.statusCode = 404; s.end()
}).listen(0, '127.0.0.1', () => {
  chrome = spawn(process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', `--user-data-dir=${profile}`, '--no-first-run', `http://127.0.0.1:${server.address().port}/`], { stdio: 'ignore' })
})
setTimeout(() => { console.error('stopped after 5 minutes'); chrome?.kill(); process.exit(1) }, 300_000).unref()
