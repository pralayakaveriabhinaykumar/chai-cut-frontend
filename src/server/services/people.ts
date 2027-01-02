import sql from '@/lib/db'
import { deleteNoted, withFiles } from './fileDeletions'
import { proBriefOn } from './proEdit'
import { mayProEdit } from './proEditAccess'

/**
 * "Forget the people in my videos" (Account settings): the faces Pro edit remembers for this creator and the names they gave them, wiped at once.
 * The faces, names and saved answers go in the database's own function (the worker makes it: jobs/read_footage.ts footage_forget_people); here,
 * the names in the plans shown in their chats. The finished reels and what they typed themselves stay. The next plan asks who is who again.
 */
export const REMEMBERED = 'We remember the people in your videos so your next edit is faster. You can clear this any time in settings.'

const missing = (e: unknown) => ['42P01', '42883'].includes((e as { code?: string })?.code ?? '')

/** Whether the settings page offers it: where Pro edit asks about people, or once did */
export async function remembersPeople(userId: string): Promise<boolean> {
  if (proBriefOn() && await mayProEdit(userId)) return true
  return (await sql`SELECT 1 FROM footage_people WHERE user_id = ${userId} LIMIT 1`.catch(e => { if (missing(e)) return []; throw e })).length > 0
}

const SOMEONE = 'this person'
/** What is read by a person in a plan; everything else in it is an id or one of our own words */
const READ = new Set(['say', 'text', 'line', 'understood', 'why', 'type_why', 'ask', 'does', 'style', 'notes'])
/** The names out of a plan's words, whole words only; ids and all else as they were */
export function withoutNames<T>(value: T, names: string[]): T {
  const known = names.map(n => n.trim()).filter(Boolean).sort((a, b) => b.length - a.length)
  if (!known.length) return value
  const some = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(?:${known.map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\p{L}\\p{M}\\p{N}])`, 'giu')
  const walk = (v: unknown, key = ''): unknown => typeof v === 'string' ? READ.has(key) ? v.replace(some, SOMEONE) : v : Array.isArray(v) ? v.map(x => walk(x, key)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)])) : v
  return walk(value) as T
}

interface Row { edit_id: string; status: string; brief: { questions?: { choices?: { person?: string }[] }[] } | null; media: Record<string, string> | null; answers: { names?: Record<string, string> } | null; decided: unknown }

/** False: the faces and names are cleared, but a picture could not be deleted yet. It is written down and tried again, by itself and at the next press */
export async function forgetPeople(userId: string): Promise<boolean> {
  const files: string[] = []
  await withFiles(files, async tx => {
    files.length = 0
    const [has] = await tx<{ people: boolean; able: boolean; briefs: boolean }[]>`SELECT to_regclass('footage_people') IS NOT NULL AS people, to_regprocedure('footage_forget_people(uuid)') IS NOT NULL AS able, to_regclass('pro_edit_briefs') IS NOT NULL AS briefs`
    // (never "forgotten" when it was not: the worker that makes the function has not started yet)
    if (has.people && !has.able) throw new Error('footage_forget_people is not there: the worker has not made it yet')
    const names = !has.people ? [] : (await tx<{ name: string }[]>`
      SELECT name FROM footage_people WHERE user_id = ${userId}
      UNION SELECT is_now #>> '{}' FROM footage_corrections WHERE user_id = ${userId} AND field = 'name' AND node_id ~ '^p[0-9]+$'`).map(r => r.name)
    // (before the plans: a video deleted at this moment takes them in the same order)
    if (has.people) await tx`SELECT footage_forget_people(${userId})`
    if (!has.briefs) return
    const rows = await tx<Row[]>`SELECT edit_id, status, brief, media, answers, decided FROM pro_edit_briefs WHERE user_id = ${userId} ORDER BY edit_id FOR UPDATE`
    names.push(...rows.flatMap(r => Object.values(r.answers?.names ?? {})))
    for (const r of rows) {
      const faces = new Set((r.brief?.questions ?? []).flatMap(q => (q.choices ?? []).flatMap(c => c.person ?? []))), media = { ...r.media }
      // (a plan that still waits for its answer keeps its pictures: they are how it asks who is who)
      if (r.status === 'answered') for (const p of faces) if (media[p]) { files.push(media[p]); delete media[p] }
      const { names: _names, ...answers } = r.answers ?? {}, clean = withoutNames({ brief: r.brief, answers: r.answers && answers, decided: r.decided }, names)
      await tx`UPDATE pro_edit_briefs SET brief = ${clean.brief ? tx.json(clean.brief as never) : null}, answers = ${clean.answers ? tx.json(clean.answers as never) : null}, decided = ${clean.decided ? tx.json(clean.decided as never) : null},
        media = ${r.media ? tx.json(media) : null} WHERE edit_id = ${r.edit_id}`
    }
  })
  // (with what an earlier press left)
  await deleteNoted((await sql<{ key: string }[]>`SELECT d.key FROM file_deletions d JOIN pro_edit_jobs j ON d.key LIKE 'pro_edits/' || j.id || '/brief/%' WHERE j.user_id = ${userId}`.catch(e => { if (missing(e)) return []; throw e })).map(r => r.key))
  return !(await sql`SELECT 1 FROM file_deletions d JOIN pro_edit_jobs j ON d.key LIKE 'pro_edits/' || j.id || '/brief/%' WHERE j.user_id = ${userId} LIMIT 1`.catch(e => { if (missing(e)) return []; throw e })).length
}

/** What the button is told (app/api/account/people): ok only when nothing is left */
export async function forgetReply(userId: string): Promise<{ status: number; body: { ok: true } | { error: string } }> {
  try {
    if (await forgetPeople(userId)) return { status: 200, body: { ok: true } }
    return { status: 503, body: { error: 'The names and faces are cleared, but some pictures of them could not be deleted yet. We will keep trying; you can also press again.' } }
  } catch (e) {
    console.error('[people] not forgotten:', e instanceof Error ? e.message : e)
    return { status: 500, body: { error: 'Could not clear this. Try again.' } }
  }
}
