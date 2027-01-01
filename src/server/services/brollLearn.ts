/**
 * B-roll v2 task 10.1 (BROLL_LEARN=on): what became of each shot the plan chose, beside its decision in broll_decisions
 * (the worker's table, lib/broll/decisions.ts). A button writes its press (swapped, remade, removed, own, resized); an
 * export then reads the clip as saved and writes what became of every chosen shot — gone or hidden: removed (own, when
 * that was the last press); another picture: swapped (remade, when Make again's picture is the one); else kept — so an
 * Undo, a delete on the timeline, the eye and a Make again that failed all end right (gate 10). The shot is found by the
 * decision it names (its note's `plan`, the worker's: gate 10) — never by time, which a cut, a trim or a drag moves.
 * From broll_feedback only the action and the reason are taken — never the note, the line said or the prompt. Rows go
 * with their clip (ON DELETE CASCADE).
 * Learnt only from the accounts in BROLL_LEARN_USERS (the team's): until the terms allow learning from creators nothing
 * of theirs is kept (PLAN.md §10 "May we learn from creators' choices?" — the owner's, 10.4), and there is no "everyone".
 */
import sql from '@/lib/db'
import { cleanAiBrolls, type AiBrollInfo } from '@/lib/aiBrolls'
import { FEEDBACK_REASONS } from './aiBrollActions'

export const learnOn = (env: Record<string, string | undefined> = process.env) => env.BROLL_LEARN?.trim().toLowerCase() === 'on'

/** Whether this account's choices are learnt from: BROLL_LEARN on and the account listed in BROLL_LEARN_USERS */
export function learnFor(email: string | null | undefined, env: Record<string, string | undefined> = process.env): boolean {
  if (!learnOn(env) || !email) return false
  return (env.BROLL_LEARN_USERS ?? '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean).includes(email.trim().toLowerCase())
}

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

/** The shots a creator can press on (the worker's kinds; a punch-in and a plain stretch have no button) */
export const PRESSABLE = ['full', 'half', 'card', 'words', 'pop'] as const

/** The decision a press is about: the one the shot names (its note's plan.n), chosen and with a button; else none (a shot put in by hand) */
export function pressedRow<R extends { n: number; kind: string; chosen: boolean }>(rows: readonly R[], n: unknown): R | null {
  if (typeof n !== 'number' || !Number.isInteger(n)) return null
  return rows.find(r => r.n === n && r.chosen && (PRESSABLE as readonly string[]).includes(r.kind)) ?? null
}

/** A planned shot as the clip has it now: the picture it shows, the one first laid, whether it shows (not hidden) */
export interface InClip { ref: string; plannedRef: string; shown: boolean }

/** The clip's notes (layers.aiBrolls, only shots still in the clip) by the decision each names; a shown copy over a hidden one */
export function inClipOf(notes: Record<string, AiBrollInfo>, shown: (id: string) => boolean): Map<number, InClip> {
  const out = new Map<number, InClip>()
  for (const [id, info] of Object.entries(notes)) {
    if (!info.plan) continue
    const here: InClip = { ref: info.alts[info.at]?.ref ?? '', plannedRef: info.plan.ref, shown: shown(id) }
    const had = out.get(info.plan.n)
    if (!had || (!had.shown && here.shown)) out.set(info.plan.n, here)
  }
  return out
}

type DecisionNow = { n: number; kind: string; chosen: boolean; outcome: string | null; outcome_reason: string | null }
/**
 * What the export writes (only the rows that change): each chosen shot with a button, from the clip and its last press —
 * not in the clip or hidden: removed (own when its own file replaced it); another picture: swapped (remade when Make again's
 * is there); the same picture: kept (resized when that was pressed: a size's Undo is not seen here). A reason stays only
 * with the outcome it was given for.
 */
export function atExport(rows: readonly DecisionNow[], inClip: ReadonlyMap<number, InClip>): Array<{ n: number; outcome: Outcome; reason: string | null }> {
  const out: Array<{ n: number; outcome: Outcome; reason: string | null }> = []
  for (const r of rows) {
    if (!r.chosen || !(PRESSABLE as readonly string[]).includes(r.kind)) continue
    const c = inClip.get(r.n), last = r.outcome
    const outcome: Outcome = !c || !c.shown ? (last === 'own' ? 'own' : 'removed')
      : c.ref !== c.plannedRef ? (last === 'remade' ? 'remade' : 'swapped')
        : last === 'resized' ? 'resized' : 'kept'
    const reason = outcome === last ? r.outcome_reason : null
    if (outcome !== last || reason !== r.outcome_reason) out.push({ n: r.n, outcome, reason })
  }
  return out
}

let ready: Promise<boolean> | null = null
/**
 * The outcome columns, once (false: the worker has not made broll_decisions here yet — nothing to write). Under the
 * worker's lock (its ensureBrollDecisions makes them too): copies of the site starting at once never race (gate 10).
 */
function ensureOutcomes(): Promise<boolean> {
  ready ??= (async () => {
    const [t] = await sql<{ t: string | null }[]>`SELECT to_regclass('public.broll_decisions')::text AS t`
    if (!t?.t) { ready = null; return false }
    await sql.begin(async tx => {
      await tx`SELECT pg_advisory_xact_lock(hashtext('broll_decisions'))`
      await tx`ALTER TABLE broll_decisions ADD COLUMN IF NOT EXISTS outcome text, ADD COLUMN IF NOT EXISTS outcome_reason text, ADD COLUMN IF NOT EXISTS outcome_at timestamptz`
    })
    return true
  })().catch(e => { ready = null; throw e })
  return ready
}
/** (a write that fails — the table made again since, say — asks for the columns again next time) */
const written = <T>(p: Promise<T>) => p.catch(e => { ready = null; throw e })

async function learnt(userId: string): Promise<boolean> {
  if (!learnOn()) return false
  const [u] = await sql<{ email: string | null }[]>`SELECT email FROM users WHERE id = ${userId}`
  return learnFor(u?.email)
}

/** A button pressed on a shot (aiBrollActions.ts logFeedback): its outcome on the decision the shot names; the last press wins */
export async function recordOutcome(userId: string, clipId: string, action: string, reason: unknown, planN: unknown): Promise<void> {
  const row = outcomeRow(action, reason)
  if (!row || typeof planN !== 'number' || !Number.isInteger(planN) || !learnOn()) return
  if (!(await learnt(userId)) || !(await ensureOutcomes())) return
  await written(sql`UPDATE broll_decisions SET outcome = ${row.outcome}, outcome_reason = ${row.reason}, outcome_at = now()
    WHERE clip_id = ${clipId} AND n = ${planN} AND chosen AND kind = ANY(${[...PRESSABLE]})`)
}

/** An export (export.ts queueRender, after the save): what became of every chosen shot, read from the clip as saved */
export async function outcomesAtExport(userId: string, clipId: string): Promise<void> {
  if (!learnOn() || !(await learnt(userId)) || !(await ensureOutcomes())) return
  const rows = await written(sql<DecisionNow[]>`SELECT n, kind, chosen, outcome, outcome_reason FROM broll_decisions WHERE clip_id = ${clipId} AND chosen`)
  if (!rows.length) return
  const [[note], shownRows] = await Promise.all([
    sql<{ layers: { aiBrolls?: unknown } | null }[]>`SELECT to_jsonb(c)->'layers' AS layers FROM clips c WHERE c.id = ${clipId}`,
    // (shown: an overlay not hidden; a B-roll part not hidden, nor its picture's box — the eye on the B-roll row)
    sql<{ id: string }[]>`SELECT o.id::text AS id FROM overlays o WHERE o.clip_id = ${clipId} AND COALESCE((to_jsonb(o)->>'hidden')::boolean, false) = false
      UNION ALL SELECT s.id::text FROM segments s WHERE s.clip_id = ${clipId} AND COALESCE((to_jsonb(s)->>'hidden')::boolean, false) = false
        AND NOT EXISTS (SELECT 1 FROM crop_boxes b WHERE b.segment_id = s.id AND b.slot_index = 0 AND COALESCE((to_jsonb(b)->>'hidden')::boolean, false))`,
  ])
  const shown = new Set(shownRows.map(r => r.id))
  for (const u of atExport(rows, inClipOf(cleanAiBrolls(note?.layers?.aiBrolls), id => shown.has(id)))) {
    await written(sql`UPDATE broll_decisions SET outcome = ${u.outcome}, outcome_reason = ${u.reason}, outcome_at = now() WHERE clip_id = ${clipId} AND n = ${u.n}`)
  }
}
