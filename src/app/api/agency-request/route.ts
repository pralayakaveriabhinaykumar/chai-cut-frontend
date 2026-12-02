import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { createAgencyRequest, openAgencyRequest } from '@/server/services/agencyRequests'
import { sendMail, siteBase } from '@/modules/auth/mailer'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** This account's open Agency request, if any (the pricing page then says "Request sent" instead of the button) */
export async function GET() {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    return NextResponse.json({ request: await openAgencyRequest(user.id) })
  } catch (err) {
    return apiError(err)
  }
}

/**
 * Ask for the Agency plan (user, 2026-12-02): signed in only. Saved, emailed to support@ (Reply-To: them) and a
 * confirmation to them. 400 carries each field's problem (`fields`), 409 an open request already, 429 too many.
 */
export async function POST(req: NextRequest) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const body = await req.json().catch(() => null)
  try {
    return NextResponse.json({ request: await createAgencyRequest(user, body, sendMail, siteBase()) })
  } catch (err) {
    const e = err as { status?: number; message?: string; fields?: Record<string, string> }
    if (e.status === 400 && e.fields) return NextResponse.json({ error: e.message, fields: e.fields }, { status: 400 })
    return apiError(err)
  }
}
