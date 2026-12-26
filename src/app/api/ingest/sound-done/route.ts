import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { realSoundDeps, soundDone, soundSwitchOn, type SoundDoneBody } from '@/server/services/soundFirst'
import { apiError } from '@/lib/api-error'
import { parseRollout } from '@/lib/deviceTasks'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Spec 015 sound first: the upload's sound file is in. Owner only, once, rate-limited; makes the video's row
// (with audio_key) and queues `transcribe` with audio_key (src/server/services/soundFirst.ts).
// DEVICE_TASKS without `sound` (unset = today): 409, nothing else is touched.
export async function POST(req: NextRequest) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const body = await req.json().catch(() => null) as SoundDoneBody | null
  // (with only a video id, the service finds its storage key and checks the switch on that)
  if (!body || !((parseRollout(process.env.DEVICE_TASKS).sound ?? 0) > 0) || (typeof body.videoId !== 'string' && (typeof body.storage_path !== 'string' || !soundSwitchOn(body.storage_path)))) {
    return NextResponse.json({ error: 'Sound first is off' }, { status: 409 })
  }
  try {
    return NextResponse.json(await soundDone(user.id, body, await realSoundDeps()))
  } catch (err) {
    return apiError(err)
  }
}
