import type { NextRequest } from 'next/server'
import { CONTRACT, TemplatePictureBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { templatePhoto, templatePicture } from '@/modules/appApi/media'
import { formUnder } from '@/server/formUnder'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** A template's picture: { icon } (a platform's), { kit } (that brand kit's logo, cut round), or form data with `file` (a photo, cut round) */
export async function POST(req: NextRequest) {
  try {
    const user = await requireAppUser(req)
    if (!(req.headers.get('content-type') ?? '').includes('multipart/form-data')) return ok(CONTRACT['media/template'].POST, await templatePicture(user.id, await body(req, TemplatePictureBody)))
    const file = (await formUnder(req, 16 * 1024 * 1024, 'Photos can be up to 15 MB.'))?.get('file')
    if (!(file instanceof File) || !file.size) throw Object.assign(new Error('Choose a photo'), { status: 400, code: 'bad_request' })
    return ok(CONTRACT['media/template'].POST, await templatePhoto(user.id, file))
  } catch (e) { return fail(e) }
}
