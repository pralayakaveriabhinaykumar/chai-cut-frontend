import type { NextRequest } from 'next/server'
import { CONTRACT, CleanSoundBody, CleanSoundGoBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { once } from '@/modules/appApi/once'
import { cleanSound, doCleanSound, endCleanSound, goCleanSound } from '@/modules/appApi/sound'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ clipId: string }> }
const C = CONTRACT['clips/[clipId]/clean-sound']

export async function GET(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireAppUser(req), { clipId } = await params
    return ok(C.GET, await cleanSound(user.id, clipId))
  } catch (e) { return fail(e) }
}

/** Pressed twice: one cleaning, one charge */
export async function POST(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireAppUser(req), { clipId } = await params
    const b = await body(req, CleanSoundBody)
    await once(req, user.id, `clean-sound:${clipId}`, () => doCleanSound(user.id, clipId, b))
    return ok(C.POST, await cleanSound(user.id, clipId))
  } catch (e) { return fail(e) }
}

export async function PATCH(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireAppUser(req), { clipId } = await params
    return ok(C.PATCH, await goCleanSound(user.id, clipId, await body(req, CleanSoundGoBody)))
  } catch (e) { return fail(e) }
}

/** Stops the cleaning; its credits come back */
export async function DELETE(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireAppUser(req), { clipId } = await params
    return ok(C.DELETE, await endCleanSound(user.id, clipId))
  } catch (e) { return fail(e) }
}
