#!/usr/bin/env node
/**
 * Sub-edit's planner runs on our server only (owner's rule, 27 Dec 2026, "Sub-edit: the device reads, the server
 * plans"). This fails (and with it `npm run build`, as prebuild, and `npm run test:subedit`) when code that can reach
 * a browser loads it:
 *
 *   • the planner — Raj's copy in src/server/subedit (scripts/sync-subedit.mjs) — may be loaded only by server code
 *     (src/server, src/app/api) and tests; browser code may take only its types and its two defaults, from
 *     src/server/subedit/types.ts (types are erased at build; the defaults are two constants);
 *   • the server's planning service (src/server/services/subeditPlan.ts) the same, types aside.
 *
 * A type-only import (`import type …`, or `export type …`) is always fine.
 *
 *   node scripts/check-no-planner.mjs            check src
 *   node scripts/check-no-planner.mjs <dir>      check another tree laid out like src (the check's own test)
 */
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const src = resolve(process.argv[2] ?? join(root, 'src'))

/** Where server code lives (may load the planner) */
const SERVER = [join(src, 'server'), join(src, 'app', 'api')]
const PLANNER = join(src, 'server', 'subedit')
const SERVICE = join(src, 'server', 'services', 'subeditPlan')
const ALLOWED = join(PLANNER, 'types')

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    if (e.name === 'node_modules' || e.name.startsWith('.')) return []
    const at = join(dir, e.name)
    return e.isDirectory() ? files(at) : /\.(m?[jt]sx?)$/.test(e.name) ? [at] : []
  })
}

const inside = (file, dir) => file === dir || file.startsWith(dir + sep)
const isTest = file => /\.test\.m?[jt]sx?$/.test(file) || file.split(sep).includes('__tests__')

/** Where an import leads (no extension), or null for a package */
function target(spec, from) {
  if (spec.startsWith('@/')) return join(src, spec.slice(2))
  if (spec.startsWith('.')) return resolve(dirname(from), spec)
  return null
}
const strip = p => p.replace(/\.(m?[jt]sx?)$/, '').replace(new RegExp(`\\${sep}index$`), '')

/** The file an import leads to (tried as the bundler does), or null */
const EXT = ['', '.ts', '.tsx', '.js', '.mjs', '.jsx', `${sep}index.ts`, `${sep}index.tsx`, `${sep}index.js`]
const all = new Set(files(src))
function fileOf(at) {
  for (const e of EXT) if (all.has(at + e)) return at + e
  return null
}

/** The value imports of a file (type-only ones left out: they are erased at build) */
const importsOf = new Map()
function imports(file) {
  if (importsOf.has(file)) return importsOf.get(file)
  const text = readFileSync(file, 'utf8')
  const out = []
  // import … from '…' / export … from '…' / import '…' / import('…') / require('…')
  const re = /(?:^|[\s;])(import|export)\s+(type\s+)?(?:[^'";]*?\sfrom\s*)?['"]([^'"]+)['"]|(?:import|require)\s*\(\s*['"]([^'"]+)['"]\s*\)/g
  for (const m of text.matchAll(re)) {
    if (m[2]) continue
    const spec = m[3] ?? m[4]
    const at = target(spec, file)
    if (!at) continue
    // (the match may start on the whitespace before the import: its line is the import's)
    const startAt = m.index + (m[0].length - m[0].trimStart().length)
    out.push({ spec, to: fileOf(at), line: text.slice(0, startAt).split('\n').length })
  }
  importsOf.set(file, out)
  return out
}

const isPlanner = f => (inside(f, PLANNER) && strip(f) !== ALLOWED) || strip(f) === SERVICE
const wrong = []

// 1. Outside server code, nothing may load the planner (pages included: one would be a slip waiting to happen)
for (const file of all) {
  if (SERVER.some(d => inside(file, d)) || isTest(file)) continue
  for (const i of imports(file)) if (i.to && isPlanner(i.to)) wrong.push(`${relative(root, file)}:${i.line}  imports ${i.spec}`)
}

// 2. From every file that runs in the browser ('use client'), follow its imports all the way: no path may reach the
//    planner (through a server module, say)
const isClient = f => /^\s*(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/\s*)*['"]use client['"]/.test(readFileSync(f, 'utf8'))
for (const start of [...all].filter(f => !isTest(f) && isClient(f))) {
  const from = new Map([[start, null]])
  const queue = [start]
  while (queue.length) {
    const f = queue.shift()
    for (const i of imports(f)) {
      if (!i.to || from.has(i.to)) continue
      from.set(i.to, f)
      if (isPlanner(i.to)) {
        const path = []
        for (let at = i.to; at; at = from.get(at)) path.unshift(relative(src, at))
        wrong.push(`browser code reaches the planner: ${path.join(' → ')}`)
        continue
      }
      queue.push(i.to)
    }
  }
}

if (wrong.length) {
  console.error(`Sub-edit's planner must stay on the server (owner's rule, 27 Dec 2026), but browser code loads it:\n  ${[...new Set(wrong)].join('\n  ')}\n` +
    'Ask the server instead (modules/editor/subedit.ts planFor → /api/clips/[clipId]/subedit/plan), or import only types (import type …).')
  process.exit(1)
}
console.log('Sub-edit planner: server only (no browser code loads it).')
