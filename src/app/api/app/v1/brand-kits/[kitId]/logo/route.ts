import type { NextRequest } from 'next/server'
import { CONTRACT } from '@/modules/appApi/contract'
import { fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { setKitLogo } from '@/modules/appApi/brandKits'
import { formUnder } from '@/server/formUnder'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** A new logo: form data with `file` (PNG, JPG or WebP) */
export async function POST(req: NextRequest, { params }: { params: Promise<{ kitId: string }> }) {
  try {
    const user = await requireAppUser(req)
    const file = (await formUnder(req, 6 * 1024 * 1024, 'The logo can be at most 5 MB'))?.get('file')
    if (!(file instanceof File)) throw Object.assign(new Error('Choose a picture'), { status: 400, code: 'bad_request' })
    return ok(CONTRACT['brand-kits/[kitId]/logo'].POST, { kit: await setKitLogo(user.id, (await params).kitId, file) })
  } catch (e) { return fail(e) }
}
