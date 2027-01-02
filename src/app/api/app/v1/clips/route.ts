import type { NextRequest } from 'next/server'
import { CONTRACT } from '@/modules/appApi/contract'
import { fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { allClips, pageOf } from '@/modules/appApi/data'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Every clip of the account, newest first (the app's Clips tab): the newest 100, or a page (?limit=30&after=…) */
export async function GET(req: NextRequest) {
  try {
    const user = await requireAppUser(req)
    return ok(CONTRACT.clips.GET, await allClips(user.id, pageOf(req)))
  } catch (e) { return fail(e) }
}
