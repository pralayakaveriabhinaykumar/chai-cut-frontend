import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { takeReading } from '@/server/services/subeditAsk'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Sub-edit read on the user's device (Job 2): the device sends only its reading; the server checks it, keeps it
// where the server reader's readings go, and plans from it as from any other (the planner never leaves the server).
//   { check: true, pay? }        before reading: may this device read the clip, what it costs ({ credits, startMs,
//                                endMs, video, tryId, tries, backup }; 402 subjects_cost when the person must agree first)
//   { cast, pay?, tryId? }       the reading (gzip allowed): 400 refused with the reason, 422 nobody in it, else
//                                what GET /subedit gives ({ saved, read }), ready to plan
//   { cant: reason }             this device can't read (a try that didn't work)
//   { failed: tryId, reason? }   the reading on the device didn't work
//   { stopped: tryId }           the person stopped it (not counted)
//                                (these three answer { tries, backup }: after 3, the backup reader may be offered)
export async function POST(req: NextRequest, { params }: { params: Promise<{ clipId: string }> }) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { clipId } = await params
  try {
    return NextResponse.json(await takeReading(user.id, clipId, req), { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    const { code, state, message } = err as { code?: string; state?: object; message?: string }
    if (code === 'reading_refused') return NextResponse.json({ error: message, code, ...state }, { status: 400 })
    return apiError(err)
  }
}
