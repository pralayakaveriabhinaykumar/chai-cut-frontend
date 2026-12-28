import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { postDeviceResult } from '@/server/services/deviceResults'
import { MAX_RESULT_BYTES } from '@/modules/device/validate'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * Spec 015 stage 4: a device's result for one task of this video ({ task, version, data }). Owner only,
 * rate-limited, size-capped, bounds-checked (server/services/deviceResults.ts). DEVICE_TASKS unset → 409.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ videoId: string }> }) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { videoId } = await params
  // (refused before the body is read when it says it is too large)
  if (Number(req.headers.get('content-length') ?? 0) > MAX_RESULT_BYTES) return NextResponse.json({ error: 'Result too large' }, { status: 413 })
  try {
    const r = await postDeviceResult(user.id, videoId, await req.text())
    return NextResponse.json(r.body, { status: r.status })
  } catch (err) {
    return apiError(err)
  }
}
