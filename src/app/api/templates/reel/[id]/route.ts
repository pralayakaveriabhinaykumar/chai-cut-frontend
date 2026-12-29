import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { apiError } from '@/lib/api-error'
import { getReel, removeReel } from '@/server/services/reelTemplates'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type P = { params: Promise<{ id: string }> }

// One template and how its reading is going (`missing`: the parts that could not be read)
export async function GET(_req: NextRequest, { params }: P) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try { return NextResponse.json(await getReel(user.id, (await params).id)) } catch (err) { return apiError(err) }
}

export async function DELETE(_req: NextRequest, { params }: P) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try { await removeReel(user.id, (await params).id); return NextResponse.json({ ok: true }) } catch (err) { return apiError(err) }
}
