import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { addReel } from '@/server/services/proEditReel'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// The reel to copy, added on the plan card (REF_FOLLOW=on): { reference: { key, name, song? }, round }. A new plan is made with it
export async function POST(req: NextRequest, { params }: { params: Promise<{ chatId: string }> }) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { chatId } = await params, body = await req.json().catch(() => null)
  try {
    return NextResponse.json(await addReel(user.id, chatId, body?.reference, body?.round))
  } catch (err: unknown) {
    return apiError(err)
  }
}
