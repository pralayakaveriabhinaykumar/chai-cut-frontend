import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { getElements, sendManual } from '@/server/services/proEditChat'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// The edit screen: what is in a finished edit (?edit=<id>) — captions, graphics' words, B-roll, music, end card
export async function GET(req: NextRequest, { params }: { params: Promise<{ chatId: string }> }) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { chatId } = await params
  try {
    return NextResponse.json(await getElements(user.id, chatId, req.nextUrl.searchParams.get('edit') ?? ''))
  } catch (err: unknown) {
    return apiError(err)
  }
}

// The creator's edits: { edit_id, manual } → a new edit made from that one, exactly as typed
export async function POST(req: NextRequest, { params }: { params: Promise<{ chatId: string }> }) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { chatId } = await params
  const body = await req.json().catch(() => null)
  try {
    return NextResponse.json(await sendManual(user.id, chatId, typeof body?.edit_id === 'string' ? body.edit_id : '', body?.manual))
  } catch (err: unknown) {
    return apiError(err)
  }
}
