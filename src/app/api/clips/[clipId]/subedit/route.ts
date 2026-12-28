import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { subEditReading } from '@/server/services/subjects'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// The editor's Sub-edit panel: the clip's Sub-edit choices and who is in its reading (the reading itself stays on the
// server: the panel asks ./plan to plan)
export async function GET(_req: NextRequest, { params }: { params: Promise<{ clipId: string }> }) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { clipId } = await params
  try {
    return NextResponse.json(await subEditReading(user.id, clipId), { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    return apiError(err)
  }
}
