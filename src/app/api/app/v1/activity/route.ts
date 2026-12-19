import type { NextRequest } from 'next/server'
import { CONTRACT } from '@/modules/appApi/contract'
import { fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { recentActivity } from '@/modules/appApi/clips'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Work that finished in the last 7 days, newest first, and how much is still running */
export async function GET(req: NextRequest) {
  try {
    const user = await requireAppUser(req)
    return ok(CONTRACT.activity.GET, await recentActivity(user.id))
  } catch (e) { return fail(e) }
}
