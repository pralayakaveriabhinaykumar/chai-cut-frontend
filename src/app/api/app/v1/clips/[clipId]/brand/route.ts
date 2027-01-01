import type { NextRequest } from 'next/server'
import { BrandBody, CONTRACT } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { clipBrand, setClipBrand } from '@/modules/appApi/account'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** The brand kit on this clip (null: none) and the ones that can go on */
export async function GET(req: NextRequest, { params }: { params: Promise<{ clipId: string }> }) {
  try {
    const user = await requireAppUser(req)
    return ok(CONTRACT['clips/[clipId]/brand'].GET, await clipBrand(user.id, (await params).clipId))
  } catch (e) { return fail(e) }
}

/** A kit put on, or the brand taken off (kit: null) */
export async function POST(req: NextRequest, { params }: { params: Promise<{ clipId: string }> }) {
  try {
    const user = await requireAppUser(req)
    const b = await body(req, BrandBody)
    return ok(CONTRACT['clips/[clipId]/brand'].POST, { kit: await setClipBrand(user.id, (await params).clipId, b.kit) })
  } catch (e) { return fail(e) }
}
