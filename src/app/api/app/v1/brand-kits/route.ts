import type { NextRequest } from 'next/server'
import { CONTRACT, NewKitBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { brandKits, newBrandKit } from '@/modules/appApi/brandKits'
import { once } from '@/modules/appApi/once'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Their brand kits and those shared with them, how many they can have, and the looks and fonts a kit can take */
export async function GET(req: NextRequest) {
  try {
    return ok(CONTRACT['brand-kits'].GET, await brandKits((await requireAppUser(req)).id))
  } catch (e) { return fail(e) }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireAppUser(req)
    const b = await body(req, NewKitBody)
    return ok(CONTRACT['brand-kits'].POST, { kit: await once(req, user.id, 'new-kit', () => newBrandKit(user.id, b.name)) })
  } catch (e) { return fail(e) }
}
