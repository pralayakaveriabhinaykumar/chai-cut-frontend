import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { answerClash, getTalkCards, sendTalkCards } from '@/server/services/proEditTalkCards'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// The lines and shots of a finished talking head edit (?edit=<id>)
export async function GET(req: NextRequest, { params }: { params: Promise<{ chatId: string }> }) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { chatId } = await params
  try {
    return NextResponse.json(await getTalkCards(user.id, chatId, req.nextUrl.searchParams.get('edit') ?? ''))
  } catch (err: unknown) {
    return apiError(err)
  }
}

// { edit_id, plan } as the lines should be, or { edit_id, clash } the answer to "you changed this in the chat too" → a new version
export async function POST(req: NextRequest, { params }: { params: Promise<{ chatId: string }> }) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { chatId } = await params
  const body = await req.json().catch(() => null), edit = typeof body?.edit_id === 'string' ? body.edit_id : ''
  try {
    return NextResponse.json(body?.clash ? await answerClash(user.id, chatId, edit, body.clash) : await sendTalkCards(user.id, chatId, edit, body?.plan))
  } catch (err: unknown) {
    return apiError(err)
  }
}
