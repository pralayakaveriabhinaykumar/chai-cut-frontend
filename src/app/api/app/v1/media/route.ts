import type { NextRequest } from 'next/server'
import { CONTRACT, RemoveMediaBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { addFile, myMedia, removeFile } from '@/modules/appApi/media'
import { formUnder } from '@/server/formUnder'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const C = CONTRACT['media']

/** Their photos, songs and videos put in clips before */
export async function GET(req: NextRequest) {
  try {
    const user = await requireAppUser(req)
    return ok(C.GET, { items: await myMedia(user.id) })
  } catch (e) { return fail(e) }
}

/** A photo or a song from the phone: form data with `kind` ('image' or 'audio') and `file` */
export async function POST(req: NextRequest) {
  try {
    const user = await requireAppUser(req)
    const form = await formUnder(req, 21 * 1024 * 1024, 'Files can be up to 20 MB'), file = form?.get('file')
    if (!(file instanceof File) || !file.size) throw Object.assign(new Error('Choose a file'), { status: 400, code: 'bad_request' })
    return ok(C.POST, { item: await addFile(user.id, form!.get('kind'), file) })
  } catch (e) { return fail(e) }
}

/** Gone from their library; never one a clip still uses */
export async function DELETE(req: NextRequest) {
  try {
    const user = await requireAppUser(req)
    const { kind, id } = await body(req, RemoveMediaBody)
    await removeFile(user.id, kind, id)
    return ok(C.DELETE, { ok: true })
  } catch (e) { return fail(e) }
}
