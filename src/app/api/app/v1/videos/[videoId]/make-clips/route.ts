import type { NextRequest } from 'next/server'
import { CONTRACT, MakeBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { once } from '@/modules/appApi/once'
import { makeClipsState, startMakeClips, stopMakeClips } from '@/modules/appApi/clips'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** The video's latest Make my clips run, and what a run costs (credits on) */
export async function GET(req: NextRequest, { params }: { params: Promise<{ videoId: string }> }) {
  try {
    const user = await requireAppUser(req)
    const { videoId } = await params
    return ok(CONTRACT['videos/[videoId]/make-clips'].GET, await makeClipsState(user.id, videoId))
  } catch (e) { return fail(e) }
}

/**
 * Make my clips. A fresh search past the included ones answers 402 search_costs with its credits: the app asks, then
 * sends again with pay: true.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ videoId: string }> }) {
  try {
    const user = await requireAppUser(req)
    const { videoId } = await params
    const b = await body(req, MakeBody)
    return ok(CONTRACT['videos/[videoId]/make-clips'].POST, await once(req, user.id, `make:${videoId}`, () => startMakeClips(user.id, videoId, b)))
  } catch (e) { return fail(e) }
}

/** Stop the running run (clips already made are kept) */
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ videoId: string }> }) {
  try {
    const user = await requireAppUser(req)
    const { videoId } = await params
    await stopMakeClips(user.id, videoId)
    return ok(CONTRACT['videos/[videoId]/make-clips'].DELETE, { ok: true })
  } catch (e) { return fail(e) }
}
