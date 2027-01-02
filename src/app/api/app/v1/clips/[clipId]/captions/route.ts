import type { NextRequest } from 'next/server'
import { CONTRACT, CaptionsBody, StopCaptionsBody, WordBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { askCaptions, fixWord, readCaptions, stopCaptions } from '@/modules/appApi/captions'
import { once } from '@/modules/appApi/once'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ clipId: string }> }
const C = CONTRACT['clips/[clipId]/captions']

/** The words, or how far their reading is */
export async function GET(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireAppUser(req)
    return ok(C.GET, await readCaptions(user.id, (await params).clipId, req.nextUrl.searchParams.get('job')))
  } catch (e) { return fail(e) }
}

/** Captions made, or made again (pressed twice: one reading, one charge) */
export async function POST(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireAppUser(req)
    const { clipId } = await params
    const b = await body(req, CaptionsBody)
    return ok(C.POST, await once(req, user.id, `captions:${clipId}`, () => askCaptions(user.id, clipId, b)))
  } catch (e) { return fail(e) }
}

/** A word put right */
export async function PATCH(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireAppUser(req)
    await fixWord(user.id, (await params).clipId, await body(req, WordBody))
    return ok(C.PATCH, { ok: true })
  } catch (e) { return fail(e) }
}

/** Stops a reading; its credits come back */
export async function DELETE(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireAppUser(req)
    const { job } = await body(req, StopCaptionsBody)
    return ok(C.DELETE, await stopCaptions(user.id, (await params).clipId, job))
  } catch (e) { return fail(e) }
}
