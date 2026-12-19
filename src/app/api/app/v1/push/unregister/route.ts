import type { NextRequest } from 'next/server'
import { CONTRACT } from '@/modules/appApi/contract'
import { fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { forgetTokens } from '@/modules/appApi/push'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** No more notifications on this phone (turned off in the app, or signing out) */
export async function POST(req: NextRequest) {
  try {
    const user = await requireAppUser(req)
    await forgetTokens({ sid: user.sid })
    return ok(CONTRACT['push/unregister'].POST, { ok: true })
  } catch (e) { return fail(e) }
}
