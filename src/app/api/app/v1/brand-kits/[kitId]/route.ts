import type { NextRequest } from 'next/server'
import { BrandKitChange, CONTRACT } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { changeBrandKit, dropBrandKit } from '@/modules/appApi/brandKits'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** What was changed in a kit */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ kitId: string }> }) {
  try {
    const user = await requireAppUser(req)
    const b = await body(req, BrandKitChange)
    return ok(CONTRACT['brand-kits/[kitId]'].PATCH, { kit: await changeBrandKit(user.id, (await params).kitId, b) })
  } catch (e) { return fail(e) }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ kitId: string }> }) {
  try {
    await dropBrandKit((await requireAppUser(req)).id, (await params).kitId)
    return ok(CONTRACT['brand-kits/[kitId]'].DELETE, { ok: true })
  } catch (e) { return fail(e) }
}
