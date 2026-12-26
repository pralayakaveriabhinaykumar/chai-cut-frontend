import { uploadTag } from '@/lib/uploadId'

/**
 * Spec 015 T044: the browser's upload id (x-upload-id, lib/uploadId.ts) kept on the video it made, and one
 * log line with its tag so the website's logs can be searched for it. Never fails the upload: no id, a
 * missing column or a database error only skip it (logged).
 */
interface Deps {
  write: (videoId: string, uploadId: string) => Promise<void>
  log: (m: string) => void
  warn?: (m: string) => void
}

const realDeps: Deps = {
  write: async (videoId, uploadId) => {
    const { default: sql } = await import('@/lib/db')
    const { ensureSafetySchema } = await import('./safetySchema')
    await ensureSafetySchema()
    await sql`UPDATE videos SET upload_id = ${uploadId} WHERE id = ${videoId} AND upload_id IS NULL`
  },
  log: m => console.log(m),
  warn: m => console.warn(m),
}

export async function saveUploadId(videoId: string, uploadId: string | null, source: 'upload' | 'link', deps: Deps = realDeps, env: Record<string, string | undefined> = process.env): Promise<void> {
  // (UPLOAD_LOG_TAGS=on only, like the worker: off = no log line and no write to videos)
  if (!uploadId || env.UPLOAD_LOG_TAGS !== 'on') return
  deps.log(`${uploadTag(uploadId)} video ${videoId} made from this ${source}`)
  try {
    await deps.write(videoId, uploadId)
  } catch (e) {
    (deps.warn ?? console.warn)(`${uploadTag(uploadId)} upload id not kept on video ${videoId}: ${e instanceof Error ? e.message : String(e)}`)
  }
}
