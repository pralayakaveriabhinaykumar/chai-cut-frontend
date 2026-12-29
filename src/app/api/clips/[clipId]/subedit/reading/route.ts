import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { keepDeviceReading, maySend, mayRead, noteTry } from '@/server/services/deviceReading'
import { readWorkerBody } from '@/server/services/subeditPlan'
import { subEditReading, subEditStatus } from '@/server/services/subjects'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Sub-edit read on the user's device (Job 2): the device sends only its reading; the server checks it, keeps it
// where the server reader's readings go, and plans from it as from any other (the planner never leaves the server).
//   { check: true, pay? }        before reading: may this device read the clip, what it costs ({ credits, startMs,
//                                endMs, video, tryId, tries, backup }; 402 subjects_cost when the person must agree first)
//   { cast, pay?, tryId?, frame? } the reading (gzip allowed): 400 refused with the reason, 422 nobody in it, else
//                                what GET /subedit gives ({ saved, read }), ready to plan; frame (the clip board): the
//                                worker frames the clip from it, answered with the Sub-edit's status as subjects/auto
//   { cant: reason }             this device can't read (a try that didn't work)
//   { failed: tryId, reason? }   the reading on the device didn't work
//   { stopped: tryId }           the person stopped it (not counted)
//                                (these three answer { tries, backup }: after 3, the backup reader may be offered)
export async function POST(req: NextRequest, { params }: { params: Promise<{ clipId: string }> }) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { clipId } = await params
  const noStore = { headers: { 'Cache-Control': 'no-store' } }
  try {
    if (!maySend(user.id)) return NextResponse.json({ error: 'Too many readings at once. Wait a few minutes and try again.' }, { status: 429 })
    // (gzip allowed; at most 64 MB once unpacked: readWorkerBody)
    const body = readWorkerBody(Buffer.from(await req.arrayBuffer()), req.headers.get('content-encoding')) as
      { check?: unknown; cast?: unknown; pay?: unknown; tryId?: unknown; frame?: unknown; cant?: unknown; failed?: unknown; stopped?: unknown; reason?: unknown } | null
    if (!body || typeof body !== 'object') return NextResponse.json({ error: 'The reading couldn’t be read.' }, { status: 400 })
    if (body.check === true) return NextResponse.json(await mayRead(user.id, clipId, body.pay), noStore)
    if (body.cant !== undefined || body.failed !== undefined || body.stopped !== undefined) return NextResponse.json(await noteTry(user.id, clipId, body), noStore)
    if (!body.cast) return NextResponse.json({ error: 'No reading was sent.' }, { status: 400 })
    const frame = body.frame === true
    try {
      await keepDeviceReading(user.id, clipId, body.cast, body.pay, undefined, { tryId: body.tryId, frame })
    } catch (err) {
      // (refused: a try that didn't work — the page is told how many, to offer the backup reader after 3)
      if ((err as { code?: string })?.code === 'reading_refused') {
        const state = await noteTry(user.id, clipId, {}).catch(() => ({ tries: 0, backup: false }))
        return NextResponse.json({ error: (err as Error).message, code: 'reading_refused', ...state }, { status: 400 })
      }
      throw err
    }
    return NextResponse.json(frame ? await subEditStatus(user.id, clipId) : await subEditReading(user.id, clipId), noStore)
  } catch (err) {
    return apiError(err)
  }
}
