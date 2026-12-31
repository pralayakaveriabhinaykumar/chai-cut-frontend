import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { getCleanSound, startCleanSound, stopCleanSound, setCleanedSound } from '@/server/services/cleanSound'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ clipId: string }> }
type Fn = (userId: string, clipId: string, body: Record<string, unknown>) => Promise<unknown>

// The editor's Clean sound: how it is (GET), clean the clip (POST {start_ms, end_ms, strength, voice_only}),
// play the cleaned or the original sound (PATCH {on}), stop (DELETE)
const answer = (fn: Fn) => async (req: NextRequest, { params }: Ctx) => {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { clipId } = await params
  try {
    return NextResponse.json(await fn(user.id, clipId, await req.json().catch(() => ({})) ?? {}))
  } catch (err) {
    return apiError(err)
  }
}
export const GET = answer(getCleanSound)
export const POST = answer(startCleanSound)
export const PATCH = answer((u, c, b) => setCleanedSound(u, c, b.on === true))
export const DELETE = answer(stopCleanSound)
