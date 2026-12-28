import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { apiError } from '@/lib/api-error'
import { useReel as startUse } from '@/server/services/reelTemplateUse'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Use the template: { video_ids, song_id?: string | null, pay?: true } (captions asked first: 402 captions_cost)
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try { return NextResponse.json(await startUse(user.id, (await params).id, await req.json().catch(() => ({})) ?? {})) } catch (err) { return apiError(err) }
}
