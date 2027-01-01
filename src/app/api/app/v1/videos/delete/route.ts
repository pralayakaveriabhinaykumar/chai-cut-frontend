import type { NextRequest } from 'next/server'
import { CONTRACT, DeleteManyBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { deleteVideos } from '@/server/services/videos'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Delete several videos at once, with their files (the website's delete): all of them or none */
export async function POST(req: NextRequest) {
  try {
    const user = await requireAppUser(req)
    const ids = [...new Set((await body(req, DeleteManyBody)).ids)]
    await deleteVideos(user.id, ids, { idle: true })
    return ok(CONTRACT['videos/delete'].POST, { deleted: ids.length })
  } catch (e) { return fail(e) }
}
