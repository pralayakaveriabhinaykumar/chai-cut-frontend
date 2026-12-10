import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { anotherHook } from '@/server/services/hooks'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// "Try another": the next moment the engine found { pay?: true }
export async function POST(req: NextRequest, { params }: { params: Promise<{ clipId: string }> }) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { clipId } = await params
  try {
    const body = await req.json().catch(() => ({}))
    return NextResponse.json(await anotherHook(user.id, clipId, body))
  } catch (err) {
    return apiError(err)
  }
}
