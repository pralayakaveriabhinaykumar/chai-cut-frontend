import type { NextRequest } from 'next/server'
import { CONTRACT } from '@/modules/appApi/contract'
import { fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { confirmMakeClips } from '@/modules/appApi/clips'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** "Make these N": yes to a run that found fewer good moments than asked for */
export async function POST(req: NextRequest, { params }: { params: Promise<{ videoId: string }> }) {
  try {
    const user = await requireAppUser(req)
    const { videoId } = await params
    await confirmMakeClips(user.id, videoId)
    return ok(CONTRACT['videos/[videoId]/make-clips/confirm'].POST, { ok: true })
  } catch (e) { return fail(e) }
}
