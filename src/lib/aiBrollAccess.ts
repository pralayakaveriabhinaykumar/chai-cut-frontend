/**
 * Who may choose Agentic (AI-enhanced) B-roll in Make my clips (Agentic B-roll stage 6, "on for a few creators
 * first", 2026-12-28): the site's switch NEXT_PUBLIC_AI_BROLL=on, and, when AI_BROLL_USERS lists anyone (emails or
 * user ids, comma-separated), only them. The worker also needs AI_BROLL=on.
 */
export function aiBrollAllowed(env: Record<string, string | undefined>, user: { id: string; email?: string | null }): boolean {
  if (env.NEXT_PUBLIC_AI_BROLL !== 'on') return false
  const list = (env.AI_BROLL_USERS ?? '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
  if (!list.length) return true
  return list.includes(user.id.toLowerCase()) || (!!user.email && list.includes(user.email.trim().toLowerCase()))
}
