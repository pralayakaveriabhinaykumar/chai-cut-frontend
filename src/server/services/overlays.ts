import { PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { r2, R2_BUCKET } from '@/lib/r2'
import { safeName } from './media'

/** A photo put on a clip: up to 25 MB (as a direct upload: directUploads.ts) */
export const MAX_PHOTO_BYTES = 25 * 1024 * 1024
const PHOTO_BY_EXT: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic', heif: 'image/heif', avif: 'image/avif' }
const err = (message: string, status: number) => Object.assign(new Error(message), { status })

/** Refuses what can't be a photo (never an SVG: it can carry script); answers its type */
export function checkPhotoFile(name: string, type: string, size: number): string {
  if (!(size > 0)) throw err('That file is empty.', 400)
  if (size > MAX_PHOTO_BYTES) throw err('Photos can be up to 25 MB. Pick a smaller picture.', 413)
  const ext = name.split('.').pop()?.toLowerCase() ?? '', is = /^image\/[\w.+-]+$/.test(type) ? type : PHOTO_BY_EXT[ext]
  if (!is || /svg/i.test(is) || ext === 'svg') throw err('Pick a JPG, PNG, WebP or GIF picture.', 415)
  return is
}

export async function uploadOverlay(userId: string, file: File) {
  const type = checkPhotoFile(file.name, file.type, file.size)
  const ext = file.name.split('.').pop()?.toLowerCase() ?? 'png'
  // (the name stays in the key: the editor's Media library shows it)
  const base = safeName(file.name.replace(/\.[^.]+$/, ''))
  const storagePath = `overlays/${userId}/${crypto.randomUUID()}${base ? `--${base}` : ''}.${ext}`

  await r2.send(new PutObjectCommand({
    Bucket: R2_BUCKET,
    Key: storagePath,
    Body: Buffer.from(await file.arrayBuffer()),
    ContentType: type,
  }))

  // Only used for immediate display right after upload — storage_path is the
  // durable reference, re-signed fresh elsewhere whenever actually needed later.
  // SigV4 presigned URLs cap at 7 days; a 1-year expiresIn here just throws.
  const preview_url = await getSignedUrl(
    r2,
    new GetObjectCommand({ Bucket: R2_BUCKET, Key: storagePath }),
    { expiresIn: 60 * 60 },
  )

  return { storage_path: storagePath, preview_url }
}
