import type { NextRequest } from 'next/server'
import { CONTRACT } from '@/modules/appApi/contract'
import { fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { clipsOf } from '@/modules/appApi/data'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** A video's clips, in the order they come in the video (as the clip board) */
export async function GET(req: NextRequest, { params }: { params: Promise<{ videoId: string }> }) {
  try {
    const user = await requireAppUser(req)
    const { videoId } = await params
    return ok(CONTRACT['videos/[videoId]/clips'].GET, { clips: await clipsOf(user.id, videoId) })
  } catch (e) { return fail(e) }
}
