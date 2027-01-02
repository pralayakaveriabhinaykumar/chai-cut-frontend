import sql from '@/lib/db'

/**
 * Who has Pro edit: PRO_EDIT=on, and the account's email in PRO_EDIT_USERS (emails, comma separated; "all" = everyone).
 * Unlike AI_BROLL_USERS, an empty list is NOBODY: an edit costs money and takes no credits yet.
 */
export function proEditFor(env: Record<string, string | undefined>, email: string | null | undefined): boolean {
  if ((env.PRO_EDIT ?? '').trim().toLowerCase() !== 'on') return false
  const list = listOf(env), who = email?.trim().toLowerCase()
  return list.includes('all') || (!!who && list.includes(who))
}
const listOf = (env: Record<string, string | undefined>) => (env.PRO_EDIT_USERS ?? '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean)

let said = false
/** Asked at every way in, with the account's own email from the database. The list itself never leaves the server */
export async function mayProEdit(userId: string): Promise<boolean> {
  if ((process.env.PRO_EDIT ?? '').trim().toLowerCase() !== 'on') return false
  if (proEditFor(process.env, null)) return true
  if (!listOf(process.env).length) {
    if (!said) console.warn('[pro-edit] PRO_EDIT is on and PRO_EDIT_USERS is empty: nobody has Pro edit. Put emails in it, or all')
    said = true
    return false
  }
  const [u] = await sql<{ email: string | null }[]>`SELECT email FROM users WHERE id = ${userId}`
  return proEditFor(process.env, u?.email)
}
