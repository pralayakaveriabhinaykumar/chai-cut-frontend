import sql from '@/lib/db'
import { deleteR2Keys } from './videos'
import { proBriefOn } from './proEdit'

/**
 * "Forget the people in my videos" (Account settings): the faces Pro edit remembers for this creator and the names they gave them, wiped at once.
 * The faces, names and saved answers go in the database's own function (the worker makes it: jobs/read_footage.ts footage_forget_people); here,
 * the names in the plans shown in their chats. The finished reels and what they typed themselves stay. The next plan asks who is who again.
 */
export const REMEMBERED = 'We remember the people in your videos so your next edit is faster. You can clear this any time in settings.'

const missing = (e: unknown) => ['42P01', '42883'].includes((e as { code?: string })?.code ?? '')

/** Whether the settings page offers it: where Pro edit asks about people, or once did */
export async function remembersPeople(userId: string): Promise<boolean> {
  if (proBriefOn()) return true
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

export async function forgetPeople(userId: string): Promise<void> {
  // (an edit of theirs that writes a name at this very moment: one of the two is stopped by the database, and this one is done again)
  for (let left = 3; ;) try { return await forget(userId) } catch (e) { if ((e as { code?: string })?.code !== '40P01' || !--left) throw e }
}
async function forget(userId: string): Promise<void> {
  const files: string[] = []
  await sql.begin(async t => {
    const tx = t as unknown as typeof sql
    const [has] = await tx<{ people: boolean; briefs: boolean }[]>`SELECT to_regclass('footage_people') IS NOT NULL AND to_regprocedure('footage_forget_people(uuid)') IS NOT NULL AS people, to_regclass('pro_edit_briefs') IS NOT NULL AS briefs`
    const names = !has.people ? [] : (await tx<{ name: string }[]>`
      SELECT name FROM footage_people WHERE user_id = ${userId}
      UNION SELECT is_now #>> '{}' FROM footage_corrections WHERE user_id = ${userId} AND field = 'name' AND node_id ~ '^p[0-9]+$'`).map(r => r.name)
    // (before the plans: a video deleted at this moment takes them in the same order)
    if (has.people) await tx`SELECT footage_forget_people(${userId})`
    if (has.briefs) {
      const rows = await tx<Row[]>`SELECT edit_id, status, brief, media, answers, decided FROM pro_edit_briefs WHERE user_id = ${userId} FOR UPDATE`
      names.push(...rows.flatMap(r => Object.values(r.answers?.names ?? {})))
      for (const r of rows) {
        const faces = new Set((r.brief?.questions ?? []).flatMap(q => (q.choices ?? []).flatMap(c => c.person ?? []))), media = { ...r.media }
        // (a plan that still waits for its answer keeps its pictures: they are how it asks who is who)
        if (r.status === 'answered') for (const p of faces) if (media[p]) { files.push(media[p]); delete media[p] }
        const { names: _names, ...answers } = r.answers ?? {}, clean = withoutNames({ brief: r.brief, answers: r.answers && answers, decided: r.decided }, names)
        await tx`UPDATE pro_edit_briefs SET brief = ${clean.brief ? tx.json(clean.brief as never) : null}, answers = ${clean.answers ? tx.json(clean.answers as never) : null}, decided = ${clean.decided ? tx.json(clean.decided as never) : null},
          media = ${r.media ? tx.json(media) : null} WHERE edit_id = ${r.edit_id}`
      }
    }
  })
  await deleteR2Keys(files)
}
