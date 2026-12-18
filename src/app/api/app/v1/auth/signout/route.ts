import type { NextRequest } from 'next/server'
import { CONTRACT } from '@/modules/appApi/contract'
import { fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { revokeSession } from '@/modules/appApi/tokens'
import { forgetTokens } from '@/modules/appApi/push'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Sign out on this phone: its tokens stop working and its device place is free */
export async function POST(req: NextRequest) {
  try {
    const me = await requireAppUser(req)
    await forgetTokens({ sid: me.sid }).catch(() => {})
    await revokeSession(me.sid, 'signed_out')
    return ok(CONTRACT['auth/signout'].POST, { ok: true })
  } catch (e) { return fail(e) }
}
