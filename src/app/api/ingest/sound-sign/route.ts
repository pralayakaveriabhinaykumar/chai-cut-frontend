import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { realSoundDeps, signSoundUpload, soundSwitchOn } from '@/server/services/soundFirst'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Spec 015 sound first: a 15-minute PUT link for the upload's sound file (audio/mp4, that size, ≤ 300 MB).
// DEVICE_TASKS without `sound` (unset = today): 409, nothing else is touched.
export async function POST(req: NextRequest) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const body = await req.json().catch(() => null) as { storage_path?: unknown; bytes?: unknown } | null
  if (typeof body?.storage_path !== 'string' || !soundSwitchOn(body.storage_path)) return NextResponse.json({ error: 'Sound first is off' }, { status: 409 })
  try {
    return NextResponse.json(await signSoundUpload(user.id, body, await realSoundDeps()))
  } catch (err) {
    return apiError(err)
  }
}
