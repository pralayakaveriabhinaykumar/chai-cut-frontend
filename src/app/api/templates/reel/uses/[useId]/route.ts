import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { apiError } from '@/lib/api-error'
import { getUse } from '@/server/services/reelTemplateUse'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

// How a use is going; the first ask that finds everything ready makes the clip
export async function GET(_req: NextRequest, { params }: { params: Promise<{ useId: string }> }) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try { return NextResponse.json(await getUse(user.id, (await params).useId)) } catch (err) { return apiError(err) }
}
