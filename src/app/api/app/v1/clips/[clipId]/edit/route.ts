import type { NextRequest } from 'next/server'
import { CONTRACT, SaveEditBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { readEdit, saveEdit } from '@/modules/appApi/edit'
import { once } from '@/modules/appApi/once'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ clipId: string }> }

/** A clip opened in the phone's editor */
export async function GET(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireAppUser(req)
    return ok(CONTRACT['clips/[clipId]/edit'].GET, await readEdit(user.id, (await params).clipId))
  } catch (e) { return fail(e) }
}

/** Saves it over the version it was made from; changed meanwhile: 409 `newer`, and the person chooses. Sent again with the same key (the answer was lost): the same answer */
export async function POST(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireAppUser(req)
    const { clipId } = await params
    const b = await body(req, SaveEditBody)
    return ok(CONTRACT['clips/[clipId]/edit'].POST, await once(req, user.id, `edit:${clipId}`, () => saveEdit(user.id, clipId, b)))
  } catch (e) { return fail(e) }
}
