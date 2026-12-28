import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { keepDeviceReading, maySend, mayRead } from '@/server/services/deviceReading'
import { readWorkerBody } from '@/server/services/subeditPlan'
import { subEditReading } from '@/server/services/subjects'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Sub-edit read on the user's device (Job 2): the device sends only its reading; the server checks it, keeps it
// where the server reader's readings go, and plans from it as from any other (the planner never leaves the server).
//   { check: true, pay? }   before reading: may this device read the clip, what it costs ({ credits, startMs, endMs };
//                            402 subjects_cost when the person must agree first, as the server's Sub-edit asks)
//   { cast, pay? }          the reading (gzip allowed): 400 refused with the reason, 422 nobody in it,
//                            else what GET /subedit gives ({ saved, read }), ready to plan
export async function POST(req: NextRequest, { params }: { params: Promise<{ clipId: string }> }) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { clipId } = await params
  try {
    if (!maySend(user.id)) return NextResponse.json({ error: 'Too many readings at once. Wait a few minutes and try again.' }, { status: 429 })
    // (gzip allowed; at most 64 MB once unpacked: readWorkerBody)
    const body = readWorkerBody(Buffer.from(await req.arrayBuffer()), req.headers.get('content-encoding')) as { check?: unknown; cast?: unknown; pay?: unknown } | null
    if (!body || typeof body !== 'object') return NextResponse.json({ error: 'The reading couldn’t be read.' }, { status: 400 })
    if (body?.check === true) return NextResponse.json(await mayRead(user.id, clipId, body.pay), { headers: { 'Cache-Control': 'no-store' } })
    if (!body?.cast) return NextResponse.json({ error: 'No reading was sent.' }, { status: 400 })
    await keepDeviceReading(user.id, clipId, body.cast, body.pay)
    return NextResponse.json(await subEditReading(user.id, clipId), { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    return apiError(err)
  }
}
