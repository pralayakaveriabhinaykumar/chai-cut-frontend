import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { uploadOverlay } from '@/server/services/overlays'
import { formUnder } from '@/server/formUnder'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const file = (await formUnder(req, 26 * 1024 * 1024, 'Photos can be up to 25 MB. Pick a smaller picture.', 413))?.get('file')
    if (!(file instanceof File)) return NextResponse.json({ error: 'No file' }, { status: 400 })
    return NextResponse.json(await uploadOverlay(user.id, file))
  } catch (err) {
    return apiError(err)
  }
}
