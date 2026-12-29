import { test } from 'node:test'
import assert from 'node:assert/strict'
import { findRisky, newFindings, type SourceFile } from './migrationCheck'

// Spec 015 T041: a database change that drops, renames, retypes or tightens something the running code
// still uses fails CI; an add-only change passes. Only statements NEW compared with the base ref count.

const f = (path: string, text: string): SourceFile => ({ path, text })

test('each risky kind is found, add-only statements are not', () => {
  const text = [
    "await db`ALTER TABLE clips ADD COLUMN IF NOT EXISTS hook text`",
    "await db`CREATE TABLE IF NOT EXISTS spend_guard (feature text primary key)`",
    "await db`CREATE INDEX IF NOT EXISTS a ON b (c)`",
    "await db`ALTER TABLE videos DROP COLUMN upload_id`",
    "await db`DROP TABLE IF EXISTS old_things`",
    "await db`ALTER TABLE videos RENAME COLUMN title TO name`",
    "await db`ALTER TABLE videos RENAME TO films`",
    "await db`ALTER TABLE clips ALTER COLUMN start_ms TYPE bigint`",
    "await db`ALTER TABLE clips ALTER COLUMN start_ms SET DATA TYPE bigint`",
    "await db`ALTER TABLE clips ALTER COLUMN title SET NOT NULL`",
    "await db`alter table clips drop column x`",
  ].join('\n')
  const kinds = findRisky(f('src/x.ts', text)).map(r => r.kind)
  assert.deepEqual(kinds, ['DROP COLUMN', 'DROP TABLE', 'RENAME', 'RENAME', 'ALTER COLUMN TYPE', 'ALTER COLUMN TYPE', 'SET NOT NULL', 'DROP COLUMN'])
})

test('comments, ordinary code and allowed lines are not findings', () => {
  const text = [
    '// we never DROP COLUMN here',
    '  * ALTER TABLE x RENAME TO y (a comment block)',
    '-- DROP TABLE x',
    'export async function renameVideo(userId: string) { return rename(userId) }',
    'const type = row.type as string',
    "await db`ALTER TABLE x DROP COLUMN y` // check-migrations: allow (owner OK, 2026-12-27)",
    "await db`ALTER TABLE x DROP CONSTRAINT IF EXISTS jobs_type_check`",
    "await db`DROP INDEX IF EXISTS billing_plans_uq`",
  ].join('\n')
  assert.deepEqual(findRisky(f('src/y.ts', text)), [])
})

test('a file marked skip-file is not scanned (the checker itself names what it looks for)', () => {
  assert.deepEqual(findRisky(f('src/lib/migrationCheck.ts', "// check-migrations: skip-file\nconst k = 'DROP COLUMN'")), [])
})

test('line numbers and the file are reported', () => {
  const [r] = findRisky(f('src/schema015/a.ts', 'one\ntwo\n  await sql`ALTER TABLE a DROP COLUMN b`\n'))
  assert.equal(r.file, 'src/schema015/a.ts')
  assert.equal(r.line, 3)
  assert.equal(r.text, 'await sql`ALTER TABLE a DROP COLUMN b`')
})

test('a statement already on the base ref is allowed; a new one fails; a moved one is allowed', () => {
  const base = [f('src/index.ts', "await db`ALTER TABLE jobs DROP CONSTRAINT IF EXISTS c`\nawait db`DROP TABLE IF EXISTS tmp_x`")]
  // the same statement now lives in another file (code moved): not new
  const moved = [f('src/migrations.ts', "    await db`DROP TABLE IF EXISTS tmp_x`")]
  assert.deepEqual(newFindings(moved, base), [])
  // a second copy of it is new (counted, not just "seen once")
  const twice = [f('src/migrations.ts', "await db`DROP TABLE IF EXISTS tmp_x`\nawait db`DROP TABLE IF EXISTS tmp_x`")]
  assert.equal(newFindings(twice, base).length, 1)
  // a new drop of a column the code still reads
  const added = [...moved, f('src/schema015/x.ts', "await sql`ALTER TABLE videos DROP COLUMN title`")]
  const found = newFindings(added, base)
  assert.equal(found.length, 1)
  assert.equal(found[0].kind, 'DROP COLUMN')
  assert.equal(found[0].file, 'src/schema015/x.ts')
})

test('an add-only change passes', () => {
  const base = [f('src/index.ts', "await db`CREATE TABLE IF NOT EXISTS a (id int)`")]
  const now = [...base, f('src/schema015/safety.ts', "await sql`ALTER TABLE videos ADD COLUMN IF NOT EXISTS upload_id text`\nawait sql`CREATE TABLE IF NOT EXISTS spend_guard (feature text PRIMARY KEY, paused_since timestamptz, reason text)`")]
  assert.deepEqual(newFindings(now, base), [])
})
