import type { NextRequest } from 'next/server'
import { CONTRACT, FinishBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { once } from '@/modules/appApi/once'
import { finishUpload } from '@/modules/appApi/uploads'
import { video } from '@/modules/appApi/data'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Joins the parts and makes the video (as the website does: its reading starts, credits are charged) */
export async function POST(req: NextRequest) {
  try {
    const user = await requireAppUser(req)
    const b = await body(req, FinishBody)
    const id = await once(req, user.id, `finish:${b.key}`, () => finishUpload(user.id, b))
    return ok(CONTRACT['uploads/finish'].POST, { video: await video(user.id, id) })
  } catch (e) { return fail(e) }
}
