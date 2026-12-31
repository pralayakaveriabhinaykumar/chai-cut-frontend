import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { getPanel, sendPanel } from '@/server/services/proEditPanel'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// A finished reel opened in “Edit video” (?edit=<id>): its cuts, its words, its song and its clips
export async function GET(req: NextRequest, { params }: { params: Promise<{ chatId: string }> }) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { chatId } = await params
  try {
    return NextResponse.json(await getPanel(user.id, chatId, req.nextUrl.searchParams.get('edit') ?? ''))
  } catch (err: unknown) {
    return apiError(err)
  }
}

// The reel as the creator set it: { edit_id, draft } → a new version
export async function POST(req: NextRequest, { params }: { params: Promise<{ chatId: string }> }) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { chatId } = await params
  const body = await req.json().catch(() => null)
  try {
    return NextResponse.json(await sendPanel(user.id, chatId, typeof body?.edit_id === 'string' ? body.edit_id : '', body?.draft))
  } catch (err: unknown) {
    return apiError(err)
  }
}
