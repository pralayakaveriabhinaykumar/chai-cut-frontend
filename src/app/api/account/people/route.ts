import { NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { forgetPeople, remembersPeople } from '@/server/services/people'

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
  try { await forgetPeople(user.id); return NextResponse.json({ ok: true }) }
  catch (e) {
    console.error('[people] not forgotten:', e instanceof Error ? e.message : e)
    return NextResponse.json({ error: 'Could not clear this. Try again.' }, { status: 500 })
  }
}
