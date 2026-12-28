import { NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { droppedShots } from '@/server/services/aiBrollActions'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** AI B-rolls: the shots Make my clips planned for this clip but left out, each with why (the worker's decision record) */
export async function GET(_req: Request, { params }: { params: Promise<{ clipId: string }> }) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { clipId } = await params
  try {
    return NextResponse.json({ dropped: await droppedShots(user.id, clipId) })
  } catch (err) {
    return apiError(err)
  }
}
