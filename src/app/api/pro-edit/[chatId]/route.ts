import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { getChat, sendChange } from '@/server/services/proEditChat'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// A chat's messages (each edit: what was asked, progress, the video and the answer)
export async function GET(_req: NextRequest, { params }: { params: Promise<{ chatId: string }> }) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { chatId } = await params
  try {
    return NextResponse.json(await getChat(user.id, chatId))
  } catch (err: unknown) {
    return apiError(err)
  }
}

// The next message: a change to the latest finished edit — { prompt, song?: { key, name } }
export async function POST(req: NextRequest, { params }: { params: Promise<{ chatId: string }> }) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { chatId } = await params
  const body = await req.json().catch(() => null)
  try {
    return NextResponse.json(await sendChange(user.id, chatId, typeof body?.prompt === 'string' ? body.prompt : '', body?.song))
  } catch (err: unknown) {
    return apiError(err)
  }
}
