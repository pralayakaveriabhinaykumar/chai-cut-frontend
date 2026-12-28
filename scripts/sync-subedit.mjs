#!/usr/bin/env node
/**
 * Sub-edit's planner is Raj's, from the iPhone app (github.com/rajkumar115/mobileR, src/editor/subedit). The website
 * plans on its own server only (owner's rule, 27 Dec 2026: only the reader may ever run on a user's device): this copy
 * lives in src/server/subedit, and only server code may load it (src/server/services/subeditPlan.ts, behind the route
 * /api/clips/[clipId]/subedit/plan). scripts/check-no-planner.mjs fails the build if browser code imports it; browser
 * code may take only the types and the two defaults from src/server/subedit/types.ts. It is the same planner the
 * worker runs (backend src/subedit, its own copy made by its src/scripts/sync-subedit.ts), so a choice made in the
 * editor frames the clip as the worker would.
 *
 * It is copied exactly, changing only:
 *   • the phone's clip doc (src/editor/doc.ts, needed for its types) becomes src/server/subedit/phoneDoc.ts, with
 *     expo-crypto → node:crypto and the Shape type written in (only the tests use it at run time);
 *   • Raj's tests come too (npm run test:subedit).
 * Every file starts with the mobileR commit it came from. KEEP IN STEP: change the planner in mobileR, then copy it
 * again here and in the backend; never edit src/server/subedit by hand, and put nothing else in it (the editor's own
 * Sub-edit code is modules/editor/subedit.ts: the copy removes, and --check reports, any file mobileR doesn't have).
 *
 *   node scripts/sync-subedit.mjs <path to a mobileR checkout>          copy
 *   node scripts/sync-subedit.mjs <path to a mobileR checkout> --check  fail if src/server/subedit differs
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'server', 'subedit')
/** The phone's own files: they talk to the iPhone's reader and the app's store, not to the planner */
const PHONE_ONLY = new Set(['useSubEdit.ts', 'run.ts'])

function fail(msg) {
  console.error(msg)
  process.exit(1)
}

/** Every file the copy is made of: where it lands in src/server/subedit, and its text */
function build(app, commit) {
  const from = join(app, 'src', 'editor', 'subedit')
  if (!existsSync(join(from, 'index.ts'))) fail(`No Sub-edit planner at ${from}: give the path to a mobileR checkout.`)
  const files = new Map()
  const head = (path) => `// Copy of mobileR ${path} @ ${commit} (scripts/sync-subedit.mjs). KEEP IN STEP: change it in mobileR, never here.\n`
  const add = (target, source, text) => files.set(target, head(source) + text)

  for (const name of readdirSync(from)) {
    if (!name.endsWith('.ts') || PHONE_ONLY.has(name)) continue
    const text = readFileSync(join(from, name), 'utf8').replace(/from '\.\.\/doc'/g, "from './phoneDoc'")
    add(name, `src/editor/subedit/${name}`, text)
  }
  const tests = join(from, '__tests__')
  for (const name of readdirSync(tests)) {
    const source = `src/editor/subedit/__tests__/${name}`
    if (name.endsWith('.json')) { files.set(join('__tests__', name), readFileSync(join(tests, name), 'utf8')); continue }
    if (!name.endsWith('.test.ts')) continue
    const text = readFileSync(join(tests, name), 'utf8').replace(/from '\.\.\/\.\.\/doc'/g, "from '../phoneDoc'")
    add(join('__tests__', name), source, text)
  }

  // The phone's clip doc, for its types (apply.ts and a test use them)
  const shape = readFileSync(join(app, 'src', 'lib', 'clips.ts'), 'utf8').match(/export type Shape = [^\n]+/)?.[0]
  if (!shape) fail('mobileR src/lib/clips.ts no longer exports Shape: update scripts/sync-subedit.mjs.')
  let doc = readFileSync(join(app, 'src', 'editor', 'doc.ts'), 'utf8')
  const before = doc
  doc = doc.replace("import { randomUUID } from 'expo-crypto'", "import { randomUUID } from 'node:crypto'")
  doc = doc.replace("import type { Shape } from '@/lib/clips'", shape.replace(/^export /, ''))
  if (doc === before || /from '(@\/|expo)/.test(doc)) fail('mobileR src/editor/doc.ts imports changed: update scripts/sync-subedit.mjs.')
  add('phoneDoc.ts', 'src/editor/doc.ts', doc)
  return files
}

/** Files under dir, as paths relative to it (with "/" or "\" as the system writes them, like the copy's keys) */
function listed(dir, sub = '') {
  return readdirSync(join(dir, sub), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? listed(dir, join(sub, e.name)) : [join(sub, e.name)])
}

const args = process.argv.slice(2)
const check = args.includes('--check')
const app = args.find((a) => !a.startsWith('--'))
if (!app) fail('Usage: node scripts/sync-subedit.mjs <path to a mobileR checkout> [--check]')
const root = resolve(app)
const commit = execFileSync('git', ['-C', root, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim()
const dirty = execFileSync('git', ['-C', root, 'status', '--porcelain', '--', 'src/editor', 'src/lib/clips.ts'], { encoding: 'utf8' }).trim()
if (dirty) fail(`The mobileR checkout has uncommitted changes in the planner:\n${dirty}\nCommit them first, so the copy names a real commit.`)
const files = build(root, commit)

const extra = existsSync(OUT) ? listed(OUT).filter((f) => !files.has(f)) : []
if (check) {
  const wrong = []
  for (const [target, text] of files) {
    const at = join(OUT, target)
    // (line endings aside: git may write the files with Windows line endings)
    if (!existsSync(at) || readFileSync(at, 'utf8').replace(/\r\n/g, '\n') !== text.replace(/\r\n/g, '\n')) wrong.push(target)
  }
  wrong.push(...extra.map((f) => `${f} (not in mobileR)`))
  if (wrong.length) fail(`src/server/subedit differs from mobileR @ ${commit} in: ${wrong.join(', ')}\nRun the copy again (without --check).`)
  console.log(`src/server/subedit matches mobileR @ ${commit} (${files.size} files).`)
} else {
  for (const [target, text] of files) {
    const at = join(OUT, target)
    mkdirSync(dirname(at), { recursive: true })
    writeFileSync(at, text)
  }
  for (const f of extra) rmSync(join(OUT, f))
  console.log(`Copied ${files.size} files from mobileR @ ${commit} into ${relative(process.cwd(), OUT) || OUT}${extra.length ? `; removed ${extra.join(', ')}` : ''}.`)
}
