import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { dropSong, songUpload } from '@/server/services/talkSong'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// The creator's own song for a talking head edit (TALK_SONG=on): { name, type, size } → where to put it ({ key, url, headers }, a signed upload)
export async function POST(req: NextRequest) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const body = await req.json().catch(() => null)
  try {
    return NextResponse.json(await songUpload(user.id, String(body?.name ?? ''), Number(body?.size ?? 0), String(body?.type ?? '')))
  } catch (err) {
    return apiError(err)
  }
}

// One that was not sent after all: { key }
export async function DELETE(req: NextRequest) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const body = await req.json().catch(() => null)
  try {
    await dropSong(user.id, body?.key)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return apiError(err)
  }
}
