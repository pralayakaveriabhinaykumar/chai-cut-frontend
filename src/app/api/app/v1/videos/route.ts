import type { NextRequest } from 'next/server'
import { CONTRACT } from '@/modules/appApi/contract'
import { fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { pageOf, videos } from '@/modules/appApi/data'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** The account's videos, newest first (as the dashboard): all, or a page (?limit=30&after=…) */
export async function GET(req: NextRequest) {
  try {
    const user = await requireAppUser(req)
    return ok(CONTRACT.videos.GET, await videos(user.id, pageOf(req)))
  } catch (e) { return fail(e) }
}
