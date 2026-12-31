import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { sendAgain, takeBack } from '@/server/services/proEditMore'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// A message that waits for the video being made (CHAT_MORE=on): { id }. POST sends one that was held back again, DELETE takes it back
const does = (work: typeof sendAgain) => async (req: NextRequest, { params }: { params: Promise<{ chatId: string }> }) => {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { chatId } = await params
  const body = await req.json().catch(() => null)
  try {
    return NextResponse.json(await work(user.id, chatId, body?.id))
  } catch (err: unknown) {
    return apiError(err)
  }
}
export const POST = does(sendAgain)
export const DELETE = does(takeBack)
