/**
 * B-roll v2 task 10.1 (BROLL_LEARN=on): what became of each shot the plan chose, beside its decision in broll_decisions
 * (the worker's table, lib/broll/decisions.ts): the editor's buttons write theirs (swapped, remade, removed, own, resized)
 * and an export writes "kept" on every chosen shot nothing was pressed on. From broll_feedback only the action and the
 * reason are taken — never the note, the line said or the prompt. Rows go with their clip (ON DELETE CASCADE).
 * Only clips the plan made have decisions (today: the accounts in BROLL_V2_USERS — the team), so until the terms allow
 * learning from creators nothing is kept of theirs (PLAN.md "May we learn from creators' choices?").
 */
import sql from '@/lib/db'
import { FEEDBACK_REASONS } from './aiBrollActions'

export const learnOn = (env: Record<string, string | undefined> = process.env) => env.BROLL_LEARN?.trim().toLowerCase() === 'on'

export const OUTCOMES = ['kept', 'swapped', 'remade', 'removed', 'own', 'resized'] as const
export type Outcome = (typeof OUTCOMES)[number]

const BY_ACTION: Record<string, Outcome> = { swap: 'swapped', remake: 'remade', remove: 'removed', own: 'own', resize: 'resized' }
/** A button's outcome; a stock search is none (nothing became of the shot yet) */
export const outcomeOf = (action: string): Outcome | null => BY_ACTION[action] ?? null

/** What of a feedback row is kept: its action as an outcome, its reason when it is one of the fixed list */
export function outcomeRow(action: string, reason: unknown): { outcome: Outcome; reason: string | null } | null {
  const outcome = outcomeOf(action)
  return outcome ? { outcome, reason: FEEDBACK_REASONS.includes(reason as never) ? reason as string : null } : null
}

/** The shots a creator can press on (a punch-in and a plain stretch have no button) */
const PRESSABLE = new Set(['full', 'half', 'card', 'words', 'pop', 'corner'])
/** How far the shot may be from its decision's start (the final look and the fitting move shots a little) */
export const NEAR_MS = 1000

/** The chosen decision a press at `startMs` (clip ms) is about: the nearest start within NEAR_MS, else the one it is inside */
export function pickDecision<R extends { n: number; kind: string; chosen: boolean; start_ms: number; end_ms: number }>(rows: readonly R[], startMs: number): R | null {
  const ok = rows.filter(r => r.chosen && PRESSABLE.has(r.kind))
  const near = ok.filter(r => Math.abs(r.start_ms - startMs) <= NEAR_MS).sort((a, b) => Math.abs(a.start_ms - startMs) - Math.abs(b.start_ms - startMs))[0]
  return near ?? ok.find(r => startMs >= r.start_ms && startMs < r.end_ms) ?? null
}

let ready: Promise<boolean> | null = null
/** The outcome columns, once (false: the worker has not made broll_decisions here yet — nothing to write) */
function ensureOutcomes(): Promise<boolean> {
  ready ??= (async () => {
    const [t] = await sql<{ t: string | null }[]>`SELECT to_regclass('public.broll_decisions')::text AS t`
    if (!t?.t) { ready = null; return false }
    await sql`ALTER TABLE broll_decisions ADD COLUMN IF NOT EXISTS outcome text, ADD COLUMN IF NOT EXISTS outcome_reason text, ADD COLUMN IF NOT EXISTS outcome_at timestamptz`
    return true
  })().catch(e => { ready = null; throw e })
  return ready
}

/** A button pressed on a shot (aiBrollActions.ts logFeedback): its outcome on the shot's decision; the last press wins */
export async function recordOutcome(clipId: string, action: string, reason: unknown, startMs: number): Promise<void> {
  if (!learnOn()) return
  const row = outcomeRow(action, reason)
  if (!row || !(await ensureOutcomes())) return
  const rows = await sql<{ n: number; kind: string; chosen: boolean; start_ms: number; end_ms: number }[]>`
    SELECT n, kind, chosen, start_ms, end_ms FROM broll_decisions WHERE clip_id = ${clipId} AND chosen`
  const d = pickDecision(rows, startMs)
  if (!d) return
  await sql`UPDATE broll_decisions SET outcome = ${row.outcome}, outcome_reason = ${row.reason}, outcome_at = now() WHERE clip_id = ${clipId} AND n = ${d.n}`
}

/** An export: every chosen shot nothing was pressed on was kept */
export async function keptAtExport(clipId: string): Promise<void> {
  if (!learnOn() || !(await ensureOutcomes())) return
  await sql`UPDATE broll_decisions SET outcome = 'kept', outcome_at = now() WHERE clip_id = ${clipId} AND chosen AND outcome IS NULL AND kind = ANY(${[...PRESSABLE]})`
}
