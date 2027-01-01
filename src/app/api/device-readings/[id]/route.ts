import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { answerReading, maySend } from '@/server/services/deviceReading'
import { readWorkerBody } from '@/server/services/subeditPlan'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// One clip Make my clips asked to be read on the device: { progress } · { cast } (gzip allowed; checked) · { failed }
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { id } = await params
  try {
    const body = readWorkerBody(Buffer.from(await req.arrayBuffer()), req.headers.get('content-encoding')) as { progress?: unknown; cast?: unknown; failed?: unknown } | null
    if (!body || typeof body !== 'object') return NextResponse.json({ error: 'That couldn’t be read.' }, { status: 400 })
    if (body.cast !== undefined && !await maySend(user.id)) return NextResponse.json({ error: 'Too many readings at once.' }, { status: 429 })
    return NextResponse.json(await answerReading(user.id, id, body))
  } catch (err) {
    return apiError(err)
  }
}
