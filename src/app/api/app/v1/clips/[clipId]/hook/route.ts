import type { NextRequest } from 'next/server'
import { CONTRACT, HookBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { once } from '@/modules/appApi/once'
import { askHook, hooks } from '@/modules/appApi/hooks'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ clipId: string }> }
const C = CONTRACT['clips/[clipId]/hook']

export async function GET(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireAppUser(req), { clipId } = await params
    return ok(C.GET, await hooks(user.id, clipId))
  } catch (e) { return fail(e) }
}

/** Pressed twice: one hook, one charge */
export async function POST(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireAppUser(req), { clipId } = await params
    const b = await body(req, HookBody)
    await once(req, user.id, `hook:${clipId}`, () => askHook(user.id, clipId, b))
    return ok(C.POST, await hooks(user.id, clipId))
  } catch (e) { return fail(e) }
}
