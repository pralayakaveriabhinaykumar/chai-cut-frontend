import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { chatsOf, startChat } from '@/server/services/proEditChat'
import { waitsFirst } from '@/server/services/proEditMore'
import { mayProEdit } from '@/server/services/proEditAccess'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Pro edit chats (only for who has it: services/proEditAccess.ts): the chats, and the account's videos to send
export async function GET(req: NextRequest) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    // (?check=1: only whether this account has Pro edit — the dashboard's button)
    if (req.nextUrl.searchParams.get('check')) return await mayProEdit(user.id) ? NextResponse.json({ on: true }) : NextResponse.json({ error: 'Not found' }, { status: 404 })
    return NextResponse.json(await chatsOf(user.id))
  } catch (err: unknown) {
    return apiError(err)
  }
}

// A new chat: { takes: [video ids, in order], prompt, contact?: { phone, handle, website }, song?: { key, name }, shape?: 'wide' }
export async function POST(req: NextRequest) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const body = await req.json().catch(() => null)
  try {
    // (CHAT_MORE: only "wait" starts no chat)
    const waits = await mayProEdit(user.id) ? waitsFirst(body?.prompt) : null
    if (waits) return NextResponse.json({ waits })
    const takes = Array.isArray(body?.takes) ? body.takes.filter((t: unknown) => typeof t === 'string') : []
    return NextResponse.json(await startChat(user.id, takes, typeof body?.prompt === 'string' ? body.prompt : '', body?.contact, body?.reference, body?.song, body?.shape))
  } catch (err: unknown) {
    return apiError(err)
  }
}
