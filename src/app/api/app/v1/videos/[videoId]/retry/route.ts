import type { NextRequest } from 'next/server'
import { CONTRACT } from '@/modules/appApi/contract'
import { fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { once } from '@/modules/appApi/once'
import { checkId } from '@/modules/appApi/data'
import { retryVideo } from '@/server/services/videos'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** A video that failed: try reading it again (as the website's Retry) */
export async function POST(req: NextRequest, { params }: { params: Promise<{ videoId: string }> }) {
  try {
    const user = await requireAppUser(req)
    const { videoId } = await params
    await once(req, user.id, `retry:${videoId}`, () => retryVideo(user.id, checkId(videoId)))
    return ok(CONTRACT['videos/[videoId]/retry'].POST, { ok: true })
  } catch (e) { return fail(e) }
}
