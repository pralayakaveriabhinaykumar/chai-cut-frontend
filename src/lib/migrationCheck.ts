/**
 * Spec 015 T041: the "old + new code" rule for database changes. A deploy runs the new SQL while the old
 * code is still serving (and the old code runs again on a rollback), so a change may only ADD: a
 * DROP COLUMN / DROP TABLE / RENAME / ALTER COLUMN … TYPE / SET NOT NULL that the running code may still
 * rely on takes it down (the 22 Dec crash came from a migration at worker start).
 *
 * This finds those statements in the code and keeps only the ones that are NEW compared with a base git
 * ref (statements already there — live today — are allowed, wherever they now live). Run by
 * scripts/check-migrations.ts (`npm run check:migrations [ref]`). A line that really must do it, with the
 * owner's OK, carries the marker `check-migrations: allow` and a reason.
 *
 * Pure (no git, no files): the script feeds it. The same file is in both repos (website + worker).
 * A file whose text has the marker `check-migrations: skip-file` is not scanned (this one: it names the
 * statements it looks for). check-migrations: skip-file
 */

export interface SourceFile { path: string; text: string }
export interface Finding { file: string; line: number; kind: RiskyKind; text: string }
export type RiskyKind = 'DROP COLUMN' | 'DROP TABLE' | 'RENAME' | 'ALTER COLUMN TYPE' | 'SET NOT NULL'

const IDENT = String.raw`"?[A-Za-z_][\w$]*"?`
export const RISKY: Array<[RiskyKind, RegExp]> = [
  ['DROP COLUMN', /\bDROP\s+COLUMN\b/i],
  ['DROP TABLE', /\bDROP\s+TABLE\b/i],
  ['RENAME', new RegExp(String.raw`\bRENAME\s+(?:COLUMN\b|CONSTRAINT\b|TO\b|${IDENT}\s+TO\b)`, 'i')],
  ['ALTER COLUMN TYPE', new RegExp(String.raw`\bALTER\s+(?:COLUMN\s+)?${IDENT}\s+(?:SET\s+DATA\s+)?TYPE\b`, 'i')],
  ['SET NOT NULL', /\bSET\s+NOT\s+NULL\b/i],
]

export const ALLOW_MARKER = 'check-migrations: allow'
export const SKIP_FILE_MARKER = 'check-migrations: skip-file'

/** A comment line (JS/TS line or block comment, SQL comment): never SQL that runs */
const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*|--)/

/** The risky statements in one file, one per line (the first kind that matches) */
export function findRisky(file: SourceFile): Finding[] {
  const out: Finding[] = []
  if (file.text.includes(SKIP_FILE_MARKER)) return out
  const lines = file.text.split(/\r?\n/)
  lines.forEach((raw, i) => {
    if (COMMENT_LINE.test(raw) || raw.includes(ALLOW_MARKER)) return
    // (a trailing comment after code: not SQL)
    const code = raw.replace(/\s\/\/\s.*$/, '').replace(/\s--\s.*$/, '')
    for (const [kind, re] of RISKY) {
      if (re.test(code)) { out.push({ file: file.path, line: i + 1, kind, text: raw.trim() }); break }
    }
  })
  return out
}

const keyOf = (f: Finding) => `${f.kind}\u0000${f.text.replace(/\s+/g, ' ')}`

/**
 * The risky statements in `current` that the base does not have. Counted across all files (a statement
 * moved to another file is not new; a second copy of one is).
 */
export function newFindings(current: SourceFile[], base: SourceFile[]): Finding[] {
  const seen = new Map<string, number>()
  for (const file of base) for (const f of findRisky(file)) seen.set(keyOf(f), (seen.get(keyOf(f)) ?? 0) + 1)
  const out: Finding[] = []
  for (const file of current) {
    for (const f of findRisky(file)) {
      const left = seen.get(keyOf(f)) ?? 0
      if (left > 0) seen.set(keyOf(f), left - 1)
      else out.push(f)
    }
  }
  return out
}

/** Which files are scanned: source and SQL under the given roots, never tests */
export function scanned(path: string): boolean {
  if (/(^|\/)node_modules\//.test(path)) return false
  if (/\.test\.(?:ts|mts|tsx|js|mjs)$/.test(path)) return false
  return /\.(?:ts|mts|tsx|js|mjs|sql)$/.test(path)
}
