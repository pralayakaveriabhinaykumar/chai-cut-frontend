/**
 * Spec 015 T041 — CI check: fails when the code gains a database change that drops, renames, retypes or
 * tightens something (DROP COLUMN / DROP TABLE / RENAME / ALTER COLUMN … TYPE / SET NOT NULL) compared
 * with a base git ref. Statements already on the ref are allowed (they are live today).
 *
 *   npm run check:migrations              # against origin/QA (MIGRATION_BASE_REF overrides)
 *   npm run check:migrations -- origin/main
 *
 * Exit 0: nothing new. Exit 1: new risky statements (listed). Exit 2: the ref can't be read.
 * Scans every source and SQL file under ROOTS (not only the migration files: SQL is run from many places),
 * tests left out. The rules: src/lib/migrationCheck.ts.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { newFindings, scanned, type SourceFile } from '../src/lib/migrationCheck'

const ROOTS = ['src']
const repo = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
const ref = process.argv[2] || process.env.MIGRATION_BASE_REF || 'origin/QA'

function git(args: string[], input?: string): Buffer {
  return execFileSync('git', args, { cwd: repo, input, maxBuffer: 512 * 1024 * 1024 })
}

function currentFiles(): SourceFile[] {
  const out: SourceFile[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name.startsWith('.')) continue
      const full = join(dir, name)
      if (statSync(full).isDirectory()) walk(full)
      else {
        const path = relative(repo, full).split(sep).join('/')
        if (scanned(path)) out.push({ path, text: readFileSync(full, 'utf8') })
      }
    }
  }
  for (const root of ROOTS) { try { walk(join(repo, root)) } catch { /* no such folder */ } }
  return out
}

function baseFiles(): SourceFile[] {
  const paths = git(['ls-tree', '-r', '--name-only', ref, '--', ...ROOTS]).toString('utf8').split('\n').filter(p => p && scanned(p))
  if (!paths.length) return []
  // every file at the ref in one git process: "<sha> blob <size>\n<bytes>\n" each
  const buf = git(['cat-file', '--batch'], paths.map(p => `${ref}:${p}`).join('\n') + '\n')
  const out: SourceFile[] = []
  let at = 0
  for (const path of paths) {
    const nl = buf.indexOf(10, at)
    const header = buf.subarray(at, nl).toString('utf8')
    const [, type, size] = header.split(' ')
    at = nl + 1
    if (type !== 'blob') continue   // (missing)
    const n = Number(size)
    out.push({ path, text: buf.subarray(at, at + n).toString('utf8') })
    at += n + 1
  }
  return out
}

try {
  git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])
} catch {
  console.error(`[check-migrations] can't read the base ref "${ref}" (fetch it first, or pass another: npm run check:migrations -- <ref>)`)
  process.exit(2)
}

const found = newFindings(currentFiles(), baseFiles())
if (!found.length) {
  console.log(`[check-migrations] ok: no new DROP / RENAME / TYPE change / SET NOT NULL compared with ${ref}`)
  process.exit(0)
}
console.error(`[check-migrations] ${found.length} new database change(s) that the running code may still depend on (compared with ${ref}):`)
for (const f of found) console.error(`  ${f.file}:${f.line}  ${f.kind}  ${f.text}`)
console.error('Database changes must be add-only (add → move the code → remove in a later release). If one really must go in,'
  + ' with the owner\'s OK, put "check-migrations: allow <reason>" on its line.')
process.exit(1)
