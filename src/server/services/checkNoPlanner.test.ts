// scripts/check-no-planner.mjs: browser code that loads Sub-edit's planner fails the build (owner's rule, 27 Dec 2026).
// Run: npx tsx --test src/server/services/checkNoPlanner.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const SCRIPT = join(process.cwd(), 'scripts', 'check-no-planner.mjs')

/** A small tree laid out like src, checked */
function check(files: Record<string, string>): { ok: boolean; out: string } {
  const dir = mkdtempSync(join(tmpdir(), 'no-planner-'))
  try {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true })
      writeFileSync(join(dir, path), text)
    }
    const r = spawnSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8' })
    return { ok: r.status === 0, out: `${r.stdout}${r.stderr}` }
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

const BASE = {
  'server/subedit/types.ts': 'export const DEFAULT_OPTIONS = {}\nexport interface Cast { id: number }\n',
  'server/subedit/index.ts': 'export function subEdit() {}\n',
  'server/services/subeditPlan.ts': "import { subEdit } from '@/server/subedit'\nexport const planClip = subEdit\n",
  'server/services/subjects.ts': "import { planClip } from './subeditPlan'\nexport const read = planClip\n",
  'app/api/clips/plan/route.ts': "import { planClip } from '@/server/services/subeditPlan'\nexport const POST = planClip\n",
}

test('the real tree passes', () => {
  const r = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
})

test('server code and types are fine', () => {
  const r = check({ ...BASE, 'components/Panel.tsx': "'use client'\nimport type { Cast } from '@/server/subedit'\nimport { DEFAULT_OPTIONS } from '@/server/subedit/types'\n" })
  assert.ok(r.ok, r.out)
})

test('a browser file that loads the planner fails', () => {
  const r = check({ ...BASE, 'components/Panel.tsx': "'use client'\nimport { subEdit } from '@/server/subedit'\n" })
  assert.equal(r.ok, false)
  assert.match(r.out, /components[\\/]Panel\.tsx:2/)
})

test('so does one that reaches it through other modules', () => {
  const r = check({ ...BASE, 'lib/x.ts': "import { read } from '@/server/services/subjects'\nexport const x = read\n", 'components/Panel.tsx': "'use client'\nimport { x } from '../lib/x'\n" })
  assert.equal(r.ok, false)
  assert.match(r.out, /Panel\.tsx → lib[\\/]x\.ts → server[\\/]services[\\/]subjects\.ts → server[\\/]services[\\/]subeditPlan\.ts/)
})
