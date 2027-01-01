import type { NextRequest } from 'next/server'
import { CONTRACT, VideoPatchBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { checkId, video } from '@/modules/appApi/data'
import { deleteVideo, renameVideo } from '@/server/services/videos'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** One video of the account (another account's: 404) */
export async function GET(req: NextRequest, { params }: { params: Promise<{ videoId: string }> }) {
  try {
    const user = await requireAppUser(req)
    const { videoId } = await params
    return ok(CONTRACT['videos/[videoId]'].GET, { video: await video(user.id, videoId) })
  } catch (e) { return fail(e) }
}

/** Rename it */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ videoId: string }> }) {
  try {
    const user = await requireAppUser(req)
    const { videoId } = await params
    await renameVideo(user.id, checkId(videoId), (await body(req, VideoPatchBody)).title)
    return ok(CONTRACT['videos/[videoId]'].PATCH, { video: await video(user.id, videoId) })
  } catch (e) { return fail(e) }
}

/** Delete a video with its clips and files (as the website's delete) */
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ videoId: string }> }) {
  try {
    const user = await requireAppUser(req)
    const { videoId } = await params
    await deleteVideo(user.id, checkId(videoId))
    return ok(CONTRACT['videos/[videoId]'].DELETE, { ok: true })
  } catch (e) { return fail(e) }
}
