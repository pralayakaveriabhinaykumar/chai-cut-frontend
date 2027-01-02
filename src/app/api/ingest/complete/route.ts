import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/server/auth'
import { completeUpload } from '@/server/services/ingest'
import { apiError } from '@/lib/api-error'
import { parseUploadId, UPLOAD_ID_HEADER } from '@/lib/uploadId'
import { saveUploadId } from '@/server/services/uploadIds'

export async function POST(req: NextRequest) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const body = await req.json().catch(() => null)
  if (!body?.storage_path) return NextResponse.json({ error: 'storage_path required' }, { status: 400 })
  const durationMs = typeof body.duration_ms === 'number' ? Math.round(body.duration_ms) : undefined
  const title = typeof body.title === 'string' ? body.title : undefined
  try {
    const made = await completeUpload(user.id, body.storage_path, durationMs, title, body.asset === true, body.pro_edit === true)
    await saveUploadId(made.video_id, parseUploadId(req.headers.get(UPLOAD_ID_HEADER)), 'upload')   // (spec 015 T044; never fails)
    return NextResponse.json(made)
  } catch (err) {
    return apiError(err)
  }
}
