import type { NextRequest } from 'next/server'
import { CONTRACT } from '@/modules/appApi/contract'
import { fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { addKitFont } from '@/modules/appApi/brandKits'
import { formUnder } from '@/server/formUnder'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** One of their own fonts: form data with `file` (TTF or OTF) */
export async function POST(req: NextRequest, { params }: { params: Promise<{ kitId: string }> }) {
  try {
    const user = await requireAppUser(req)
    const file = (await formUnder(req, 11 * 1024 * 1024, 'A font file can be at most 10 MB'))?.get('file')
    if (!(file instanceof File)) throw Object.assign(new Error('Choose a font file'), { status: 400, code: 'bad_request' })
    return ok(CONTRACT['brand-kits/[kitId]/font'].POST, { kit: await addKitFont(user.id, (await params).kitId, file) })
  } catch (e) { return fail(e) }
}
