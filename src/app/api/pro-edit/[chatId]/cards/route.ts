import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { getCards, sendCards } from '@/server/services/proEditChat'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// The shots of a finished reel as a row of cards (?edit=<id>), and those of the upload that could take a place
export async function GET(req: NextRequest, { params }: { params: Promise<{ chatId: string }> }) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { chatId } = await params
  try {
    return NextResponse.json(await getCards(user.id, chatId, req.nextUrl.searchParams.get('edit') ?? ''))
  } catch (err: unknown) {
    return apiError(err)
  }
}

// The row as it should be: { edit_id, cards: [{ window, place }] } → a new version, made as a message's change is
export async function POST(req: NextRequest, { params }: { params: Promise<{ chatId: string }> }) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { chatId } = await params
  const body = await req.json().catch(() => null)
  try {
    return NextResponse.json(await sendCards(user.id, chatId, typeof body?.edit_id === 'string' ? body.edit_id : '', body?.cards))
  } catch (err: unknown) {
    return apiError(err)
  }
}
