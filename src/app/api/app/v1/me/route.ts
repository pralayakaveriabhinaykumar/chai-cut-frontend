import type { NextRequest } from 'next/server'
import { CONTRACT, NameBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { me, userRow } from '@/modules/appApi/data'
import { updateName } from '@/server/services/account'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Who is signed in: profile, how the account signs in, plan and its limits, usage, credits, Trial */
export async function GET(req: NextRequest) {
  try {
    const user = await requireAppUser(req)
    return ok(CONTRACT.me.GET, await me(user.id))
  } catch (e) { return fail(e) }
}

/** Change the name (the website's rules: one line, trimmed; empty clears it) */
export async function PATCH(req: NextRequest) {
  try {
    const user = await requireAppUser(req)
    const b = await body(req, NameBody)
    await updateName(user.id, b.name)
    return ok(CONTRACT.me.PATCH, { user: await userRow(user.id) })
  } catch (e) { return fail(e) }
}
