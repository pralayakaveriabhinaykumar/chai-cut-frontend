import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { getHooks, makeHook } from '@/server/services/hooks'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// The clip's hooks (newest first), and whether hooks are switched on
export async function GET(_req: NextRequest, { params }: { params: Promise<{ clipId: string }> }) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { clipId } = await params
  try {
    return NextResponse.json(await getHooks(user.id, clipId))
  } catch (err) {
    return apiError(err)
  }
}

// "Make hook": { pay?: true } (asked first: 402 hook_cost)
export async function POST(req: NextRequest, { params }: { params: Promise<{ clipId: string }> }) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { clipId } = await params
  try {
    const body = await req.json().catch(() => ({}))
    return NextResponse.json(await makeHook(user.id, clipId, body))
  } catch (err) {
    return apiError(err)
  }
}
