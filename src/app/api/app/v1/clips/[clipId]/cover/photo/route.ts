import type { NextRequest } from 'next/server'
import { CONTRACT } from '@/modules/appApi/contract'
import { fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { coverPhoto } from '@/modules/appApi/covers'
import { formUnder } from '@/server/formUnder'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** A photo to put on a cover: form data with `file` */
export async function POST(req: NextRequest, { params }: { params: Promise<{ clipId: string }> }) {
  try {
    const user = await requireAppUser(req), { clipId } = await params
    const file = (await formUnder(req, 5 * 1024 * 1024, 'This photo is too big.'))?.get('file')
    if (!(file instanceof File) || !file.size) throw Object.assign(new Error('Choose a photo'), { status: 400, code: 'bad_request' })
    return ok(CONTRACT['clips/[clipId]/cover/photo'].POST, await coverPhoto(user.id, clipId, file))
  } catch (e) { return fail(e) }
}
