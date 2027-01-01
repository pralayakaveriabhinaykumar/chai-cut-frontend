import type { NextRequest } from 'next/server'
import { CONTRACT } from '@/modules/appApi/contract'
import { fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { devices, signOutOthers } from '@/modules/appApi/account'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Where this account is signed in now, this phone first */
export async function GET(req: NextRequest) {
  try {
    const user = await requireAppUser(req)
    return ok(CONTRACT['me/devices'].GET, await devices(user))
  } catch (e) { return fail(e) }
}

/** Signs out everywhere but here */
export async function DELETE(req: NextRequest) {
  try {
    await signOutOthers(await requireAppUser(req))
    return ok(CONTRACT['me/devices'].DELETE, { ok: true })
  } catch (e) { return fail(e) }
}
