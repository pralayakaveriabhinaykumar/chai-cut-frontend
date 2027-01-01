/**
 * A failure in the logs, as one line: the request's id (Railway's own, the same as in its request list and in the answer's
 * x-railway-request-id header), the error's code and where it happened. Nothing personal: emails, sign-in tokens, signed
 * links and the values a database error quotes are blanked out.
 */
export function blank(text: string): string {
  return text
    .replace(/[^\s"'<>()=,;:]+@[^\s"'<>()=,;:]+\.[^\s"'<>()=,;:]+/g, '[email]')
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[token]')
    .replace(/\b(Bearer)\s+\S+/gi, '$1 [token]')
    .replace(/(https?:\/\/[^\s"'?]+)\?[^\s"']*/g, '$1?[…]')
    .replace(/(Key \([^)]*\)=)\(.*?\)(?= (?:already|is|conflicts)|$)/g, '$1(…)')
    .replace(/(invalid input (?:syntax|value)[^:]*: )".*"/g, '$1"…"')
}

export function errorLine(where: string, err: unknown, requestId?: string | null): string {
  const e = err as { name?: string; message?: string; code?: unknown; stack?: string } | null
  const message = typeof e?.message === 'string' ? e.message : String(err)
  // (the stack repeats the message: only its places are kept)
  const at = (typeof e?.stack === 'string' ? e.stack : '').split('\n').filter(l => /^\s+at /.test(l)).slice(0, 6).map(l => l.trim().slice(3))
  return JSON.stringify({ level: 'error', where, request: requestId ?? undefined, code: typeof e?.code === 'string' ? e.code : undefined,
    message: blank(`${e?.name && e.name !== 'Error' ? `${e.name}: ` : ''}${message}`).slice(0, 500), at: at.length ? at : undefined })
}

/** Never throws, and never waited for */
export function logError(where: string, err: unknown): void {
  void (async () => {
    // (outside a request: a sweep, a test)
    const id = await import('next/headers').then(h => h.headers()).then(h => h.get('x-railway-request-id')).catch(() => null)
    console.error(errorLine(where, err, id))
  })().catch(() => {})
}
