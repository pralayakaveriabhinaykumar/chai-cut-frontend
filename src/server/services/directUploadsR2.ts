import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { r2, R2_BUCKET } from '@/lib/r2'
import type { UploadStore } from './directUploads'

/** The direct uploads' storage calls on R2 (spec 015 T073) */
export const r2UploadStore: UploadStore = {
  // The type and the exact length are signed: a PUT with another type or size is refused by R2
  signPut: (key, type, size, expiresIn) => getSignedUrl(
    r2, new PutObjectCommand({ Bucket: R2_BUCKET, Key: key, ContentType: type, ContentLength: size }),
    { expiresIn, signableHeaders: new Set(['content-type', 'content-length']) },
  ),
  signGet: (key, expiresIn) => getSignedUrl(r2, new GetObjectCommand({ Bucket: R2_BUCKET, Key: key }), { expiresIn }),
  head: async key => {
    const h = await r2.send(new HeadObjectCommand({ Bucket: R2_BUCKET, Key: key })).catch(() => null)
    return h ? { size: Number(h.ContentLength ?? 0), type: h.ContentType ?? '' } : null
  },
  // (never more than maxBytes is read, whatever is stored)
  read: async (key, maxBytes) => {
    const res = await r2.send(new GetObjectCommand({ Bucket: R2_BUCKET, Key: key, Range: `bytes=0-${Math.max(0, maxBytes - 1)}` }))
    return Buffer.from(await res.Body!.transformToByteArray())
  },
  remove: async key => { await r2.send(new DeleteObjectCommand({ Bucket: R2_BUCKET, Key: key })) },
}
