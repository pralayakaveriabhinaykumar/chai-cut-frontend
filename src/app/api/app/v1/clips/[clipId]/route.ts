import type { NextRequest } from 'next/server'
import { CONTRACT, ClipPatchBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { clipDetail, updateClip } from '@/modules/appApi/clips'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** One clip of the account with what its page needs (another account's: 404) */
export async function GET(req: NextRequest, { params }: { params: Promise<{ clipId: string }> }) {
  try {
    const user = await requireAppUser(req)
    const { clipId } = await params
    return ok(CONTRACT['clips/[clipId]'].GET, { clip: await clipDetail(user.id, clipId) })
  } catch (e) { return fail(e) }
}

/** Rename ({ title }: empty puts back "Clip N") and the heart ({ favorite }) */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ clipId: string }> }) {
  try {
    const user = await requireAppUser(req)
    const { clipId } = await params
    const b = await body(req, ClipPatchBody)
    return ok(CONTRACT['clips/[clipId]'].PATCH, { clip: await updateClip(user.id, clipId, b) })
  } catch (e) { return fail(e) }
}
