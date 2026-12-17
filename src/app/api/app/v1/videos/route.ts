import type { NextRequest } from 'next/server'
import { CONTRACT } from '@/modules/appApi/contract'
import { fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { videos } from '@/modules/appApi/data'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** The account's videos, newest first (as the dashboard) */
export async function GET(req: NextRequest) {
  try {
    const user = await requireAppUser(req)
    return ok(CONTRACT.videos.GET, { videos: await videos(user.id) })
  } catch (e) { return fail(e) }
}
