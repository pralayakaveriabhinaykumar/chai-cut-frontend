import type { NextRequest } from 'next/server'
import { CONTRACT } from '@/modules/appApi/contract'
import { fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { videoLink } from '@/modules/appApi/clips'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** A link to the video, to pick a moment in it */
export async function GET(req: NextRequest, { params }: { params: Promise<{ videoId: string }> }) {
  try {
    const user = await requireAppUser(req)
    const { videoId } = await params
    return ok(CONTRACT['videos/[videoId]/play'].GET, { url: await videoLink(user.id, videoId) })
  } catch (e) { return fail(e) }
}
