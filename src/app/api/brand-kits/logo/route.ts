import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { readBrandLogo, uploadBrandLogo } from '@/server/services/brandKits'
import { formUnder } from '@/server/formUnder'
import { apiError } from '@/lib/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** A logo for a brand kit (form field "file"): { path, url, colors } — its own colours read from it */
export async function POST(req: NextRequest) {
  const user = await requireUser()
  try {
    const file = (await formUnder(req, 6 * 1024 * 1024, 'The logo can be at most 5 MB'))?.get('file')
    if (!(file instanceof File)) return NextResponse.json({ error: 'No file' }, { status: 400 })
    return NextResponse.json(await uploadBrandLogo(user.id, file))
  } catch (err) {
    return apiError(err)
  }
}

/** One of the user's own logo pictures (?path=brand/<user>/…): Adjust crops it again in the browser */
export async function GET(req: NextRequest) {
  const user = await requireUser()
  try {
    const { body, type } = await readBrandLogo(user.id, req.nextUrl.searchParams.get('path') ?? '')
    return new NextResponse(body as BodyInit, { headers: { 'Content-Type': type, 'Cache-Control': 'private, max-age=86400' } })
  } catch (err) {
    return apiError(err)
  }
}
