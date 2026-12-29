import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { apiError } from '@/lib/api-error'
import { listReels, startReel } from '@/server/services/reelTemplates'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// The person's templates, newest first
export async function GET() {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try { return NextResponse.json({ templates: await listReels(user.id) }) } catch (err) { return apiError(err) }
}

// Read an uploaded reel into a template: { key, pay?: true } (asked first: 402 reel_cost)
export async function POST(req: NextRequest) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try { return NextResponse.json(await startReel(user.id, await req.json().catch(() => ({})) ?? {})) } catch (err) { return apiError(err) }
}
