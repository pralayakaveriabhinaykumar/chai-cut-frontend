import type { NextRequest } from 'next/server'
import { CONTRACT, NewClipBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { clip, clipsOf } from '@/modules/appApi/data'
import { once } from '@/modules/appApi/once'
import { newClip } from '@/modules/appApi/clips'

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

/** A clip cut by hand */
export async function POST(req: NextRequest, { params }: { params: Promise<{ videoId: string }> }) {
  try {
    const user = await requireAppUser(req)
    const { videoId } = await params
    const b = await body(req, NewClipBody)
    const id = await once(req, user.id, `new-clip:${videoId}`, () => newClip(user.id, videoId, b))
    return ok(CONTRACT['videos/[videoId]/clips'].POST, { clip: await clip(user.id, id) })
  } catch (e) { return fail(e) }
}
