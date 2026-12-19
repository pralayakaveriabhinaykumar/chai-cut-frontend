import type { NextRequest } from 'next/server'
import { CONTRACT } from '@/modules/appApi/contract'
import { fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { notices } from '@/modules/appApi/data'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** The facts the account banners come from (credits low, Trial ending, storage) — as the website's /api/notices */
export async function GET(req: NextRequest) {
  try {
    const user = await requireAppUser(req)
    return ok(CONTRACT.notices.GET, await notices(user.id))
  } catch (e) { return fail(e) }
}
