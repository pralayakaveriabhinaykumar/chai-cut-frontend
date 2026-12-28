import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { waitingReadings } from '@/server/services/deviceReading'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Make my clips read on the device (Job 2, stage 9): the clips of this video waiting for the open page to read them
export async function GET(_req: NextRequest, { params }: { params: Promise<{ videoId: string }> }) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { videoId } = await params
  try {
    return NextResponse.json({ waiting: await waitingReadings(user.id, videoId) }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    return apiError(err)
  }
}
