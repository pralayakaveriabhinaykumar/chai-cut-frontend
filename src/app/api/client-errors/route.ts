import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { allowed, cleanReport, recordClientError } from '@/server/services/clientErrors'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Largest report body read (the fields are cut smaller still: server/services/clientErrors.ts LIMITS) */
const MAX_BODY = 32_000

/**
 * A crash in the browser, from an error page (lib/reportClientError.ts). Open to signed-out visitors too (a
 * landing page can crash); kept with the account when signed in. Always answers 204: the page that sent it is
 * already showing its error and must not depend on this.
 */
export async function POST(req: NextRequest) {
  try {
    const raw = await req.text()
    if (raw.length > MAX_BODY) return new NextResponse(null, { status: 204 })
    const report = cleanReport(JSON.parse(raw), req.headers.get('user-agent'))
    if (!report) return new NextResponse(null, { status: 204 })
    const session = await auth().catch(() => null)
    const userId = session?.user?.id ?? null
    const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown'
    if (!allowed(userId ?? `ip:${ip}`)) return new NextResponse(null, { status: 204 })
    await recordClientError(report, userId)
  } catch {
    /* a broken report is dropped */
  }
  return new NextResponse(null, { status: 204 })
}
