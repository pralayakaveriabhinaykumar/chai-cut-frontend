import type { NextRequest } from 'next/server'
import { CONTRACT } from '@/modules/appApi/contract'
import { fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { photoLink } from '@/modules/appApi/account'
import { removePhoto, savePhoto } from '@/server/services/account'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** The profile photo, as a link the phone can show (null: none) */
export async function GET(req: NextRequest) {
  try {
    const user = await requireAppUser(req)
    return ok(CONTRACT['me/photo'].GET, { url: await photoLink(user.id) })
  } catch (e) { return fail(e) }
}

/** A new one: form data with `file`, a small square picture (the website's limits) */
export async function POST(req: NextRequest) {
  try {
    const user = await requireAppUser(req)
    const file = (await req.formData().catch(() => null))?.get('file')
    if (!(file instanceof File)) throw Object.assign(new Error('Choose a photo'), { status: 400, code: 'bad_request' })
    await savePhoto(user.id, file)
    return ok(CONTRACT['me/photo'].POST, { url: await photoLink(user.id) })
  } catch (e) { return fail(e) }
}

export async function DELETE(req: NextRequest) {
  try {
    await removePhoto((await requireAppUser(req)).id)
    return ok(CONTRACT['me/photo'].DELETE, { ok: true })
  } catch (e) { return fail(e) }
}
