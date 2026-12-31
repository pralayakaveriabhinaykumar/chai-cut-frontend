import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { getLookRead, startLookRead } from '@/server/services/look'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// "Enhance video": what was measured in the clip's footage, or how it is going
export async function GET(_req: NextRequest, { params }: { params: Promise<{ clipId: string }> }) {
  const user = await requireUser()
  const { clipId } = await params
  try {
    return NextResponse.json(await getLookRead(user.id, clipId))
  } catch (err) {
    return apiError(err)
  }
}

// Measure it: { start_ms, end_ms } of the source video
export async function POST(req: NextRequest, { params }: { params: Promise<{ clipId: string }> }) {
  const user = await requireUser()
  const { clipId } = await params
  try {
    return NextResponse.json(await startLookRead(user.id, clipId, await req.json().catch(() => ({}))))
  } catch (err) {
    return apiError(err)
  }
}
