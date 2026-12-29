import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { apiError } from '@/lib/api-error'
import { songsFor } from '@/server/services/reelTemplateUse'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Our songs nearest the reel's tempo
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try { return NextResponse.json({ songs: await songsFor(user.id, (await params).id) }) } catch (err) { return apiError(err) }
}
