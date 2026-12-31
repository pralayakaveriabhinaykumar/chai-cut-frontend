import { NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { forgetReply, remembersPeople } from '@/server/services/people'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Whether Pro edit remembers people for this account (the settings page shows its card then): { on } */
export async function GET() {
  const user = await requireUser()
  try { return NextResponse.json({ on: await remembersPeople(user.id) }) }
  catch { return NextResponse.json({ error: 'Could not read the setting' }, { status: 500 }) }
}

/** "Forget the people in my videos": the signed-in creator's own, whoever asks; pressed twice is as once */
export async function DELETE() {
  const user = await requireUser()
  const { status, body } = await forgetReply(user.id)
  return NextResponse.json(body, { status })
}
