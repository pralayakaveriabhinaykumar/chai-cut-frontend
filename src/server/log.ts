/**
 * A failure in the logs, as one line: the request's id (Railway's own, the same as in its request list and in the answer's
 * x-railway-request-id header), the error's code and where it happened. Nothing personal: emails, sign-in tokens, signed
 * links and the values a database error quotes are blanked out.
 */
export function blank(text: string): string {
  return text
    .replace(/\/\/[^\s\/@]+@/g, '//[…]@')
    .replace(/[^\s"'<>()=,;:\/?&]+(?:@|%40)[^\s"'<>()=,;:\/?&]+/gi, '[email]')
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[token]')
    .replace(/\b(Bearer)\s+\S+/gi, '$1 [token]')
    .replace(/(https?:\/\/[^\s"'?]+)\?[^\s"']*/g, '$1?[…]')
    .replace(/\b([\w-]*(?:token|secret|password|signature|otp))(["']?(?:\s*[:=]\s*|\s+)["']?)(?=[^\s"'&]*\d|[^\s"'&]{16,})[^\s"'&,}]+/gi, '$1$2[…]')
    .replace(/\b((?:invalid|wrong|verification|sign-?in|reset|login) code\W+)\d{4,8}\b/gi, '$1[…]')
    .replace(/(\/(?:reset-password|restore|verify|invite)\/)[^\s\/"']+/gi, '$1[…]')
    .replace(/".*(?= is not valid JSON)/s, '[…]')
    .replace(/(Key \([^)]*\)=)\(.*?\)(?= (?:already|is|conflicts)|$)/gs, '$1(…)')
    .replace(/(invalid input (?:syntax|value)[^:]*: )".*"/gs, '$1"…"')
}

export function errorLine(where: string, err: unknown, requestId?: string | null): string {
  const e = err as { name?: string; message?: string; code?: unknown; stack?: string } | null
  const message = typeof e?.message === 'string' ? e.message : String(err)
  // (the stack repeats the message: only its places are kept)
  const at = (typeof e?.stack === 'string' ? e.stack : '').split('\n').filter(l => /^\s+at /.test(l)).slice(0, 6).map(l => l.trim().slice(3))
  return JSON.stringify({ level: 'error', where, request: requestId ?? undefined, code: typeof e?.code === 'string' ? blank(e.code).slice(0, 60) : undefined,
    message: blank(`${e?.name && e.name !== 'Error' ? `${e.name}: ` : ''}${message}`.slice(0, 2000)).slice(0, 500), at: at.length ? at : undefined })
}

/** Never throws, and never waited for */
export function logError(where: string, err: unknown): void {
  void (async () => {
    // (outside a request: a sweep, a test)
    const id = await import('next/headers').then(h => h.headers()).then(h => h.get('x-railway-request-id')).catch(() => null)
    console.error(errorLine(where, err, id))
  })().catch(() => {})
}
