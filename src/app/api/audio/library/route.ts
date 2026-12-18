import { NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { listSounds } from '@/server/services/soundLibrary'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// The sounds the Music tool lists
export async function GET() {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    return NextResponse.json({ sounds: await listSounds() })
  } catch (err) {
    return apiError(err)
  }
}
