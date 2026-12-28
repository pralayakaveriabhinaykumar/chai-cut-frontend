import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { uploadIn } from '@/server/services/proEditChat'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// A clip of a chat still being written is in: the worker reads it while the others upload (READ_AHEAD=on). { video_id }
export async function POST(req: NextRequest) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const body = await req.json().catch(() => null)
  try {
    return NextResponse.json({ reading: await uploadIn(user.id, String(body?.video_id ?? '')) })
  } catch (err: unknown) {
    return apiError(err)
  }
}
