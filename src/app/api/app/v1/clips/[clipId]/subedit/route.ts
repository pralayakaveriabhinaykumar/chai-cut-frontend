import type { NextRequest } from 'next/server'
import { CONTRACT, SubEditBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { once } from '@/modules/appApi/once'
import { readOnServer, readSubEdit, stopReading } from '@/modules/appApi/subedit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ clipId: string }> }
const C = CONTRACT['clips/[clipId]/subedit']

export async function GET(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireAppUser(req)
    return ok(C.GET, await readSubEdit(user.id, (await params).clipId))
  } catch (e) { return fail(e) }
}

/** Read on our server (pressed twice: one reading, one charge) */
export async function POST(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireAppUser(req)
    const { clipId } = await params
    const b = await body(req, SubEditBody)
    return ok(C.POST, await once(req, user.id, `subedit:${clipId}`, () => readOnServer(user.id, clipId, b)))
  } catch (e) { return fail(e) }
}

/** Stops the server's reading; its credits come back */
export async function DELETE(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireAppUser(req)
    return ok(C.DELETE, await stopReading(user.id, (await params).clipId))
  } catch (e) { return fail(e) }
}
