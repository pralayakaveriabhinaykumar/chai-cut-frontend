import type { NextRequest } from 'next/server'
import { CONTRACT, LinkBody } from '@/modules/appApi/contract'
import { body, fail, ok } from '@/modules/appApi/respond'
import { requireAppUser } from '@/modules/appApi/guard'
import { once } from '@/modules/appApi/once'
import { ingestLink } from '@/server/services/ingest'
import { video } from '@/modules/appApi/data'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Import a video from a Google Drive or Dropbox link (as the website: it may wait for an OK on its credits) */
export async function POST(req: NextRequest) {
  try {
    const user = await requireAppUser(req)
    const b = await body(req, LinkBody)
    const made = await once(req, user.id, `link:${b.url}`, async () => ({ video_id: (await ingestLink(user.id, b.url)).video_id as string }))
    return ok(CONTRACT['videos/link'].POST, { video: await video(user.id, made.video_id as string) })
  } catch (e) { return fail(e) }
}
