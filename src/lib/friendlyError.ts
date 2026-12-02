/**
 * Why something failed, in plain words (user, 2026-11-12) — shared by the clip board's banner and the editor's
 * export banner. No connection → say so; a clear reason from the server ("The clip is too short") → as it is;
 * anything technical (a database message, "NaN", "Failed to fetch", broken JSON, a stack line) or nothing at
 * all → a plain "something went wrong", never the raw text.
 */
export function friendlyError(e: unknown): string {
  let msg = (e instanceof Error ? e.message : typeof e === 'string' ? e : '').trim()
  // Runs that failed before 2026-11-29 kept the clip finder's own words (user: "that error need to be more
  // understandable"); newer ones say this already (server/services/clipFinder.ts FINDER_FAILED)
  if (/clip-finder windows failed/i.test(msg)) msg = 'The AI couldn’t pick clips from this video. This can happen with songs and music videos.'
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false
  if (offline || /failed to fetch|networkerror|network request failed|load failed|err_internet/i.test(msg)) {
    return 'Check your connection and try again.'
  }
  const technical = !msg || msg.length > 160 || /\bNaN\b/.test(msg) ||
    /\bundefined\b|\bnull\b|syntax|unexpected token|json|invalid input|violates|constraint|relation |column |type integer|uuid|econn|timeout|internal server|stack|\bat \S+ \(|^\d{3}\b|^error:?$/i.test(msg)
  if (technical) return 'Something went wrong on our side. Please try again.'
  return /[.!?]$/.test(msg) ? msg : `${msg}.`
}
