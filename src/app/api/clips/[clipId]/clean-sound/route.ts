import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { getCleanSound, goToCleanSound, measureCleanSound, startCleanSound, stopCleanSound } from '@/server/services/cleanSound'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ clipId: string }> }
type Fn = (userId: string, clipId: string, body: Record<string, unknown>) => Promise<unknown>

// The editor's Clean sound: how it is (GET), listen to the clip for what to suggest (POST {measure: true, start_ms, end_ms}), do the steps
// asked for (POST {start_ms, end_ms, strength, steps, pay}), go to another version or the original (PATCH {at} or {id}), stop (DELETE)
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
export const POST = answer((u, c, b) => (b.measure === true ? measureCleanSound(u, c, b) : startCleanSound(u, c, b)))
export const PATCH = answer(goToCleanSound)
export const DELETE = answer(stopCleanSound)
