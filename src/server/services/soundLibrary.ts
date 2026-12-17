import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { PutObjectCommand } from '@aws-sdk/client-s3'
import { r2, R2_BUCKET } from '@/lib/r2'
import { safeName } from './media'
import { musicUrl } from './music'
import { SOUNDS } from '@/modules/editor/soundCatalog'

const err = (message: string, status: number) => Object.assign(new Error(message), { status })

/**
 * Adds a sound of our library (modules/editor/soundCatalog.ts) to the user's audio storage, exactly as an
 * uploaded song is: it plays after a reload, shows in Media, and is in the export with nothing else to
 * change. The same sound added again is the same file (its key is made from the user and the sound).
 */
export async function importSound(userId: string, id: string): Promise<{ storage_path: string; url: string; duration_ms: number; name: string }> {
  // (only an id from our list ever becomes a file name)
  const item = SOUNDS.find(s => s.id === id)
  if (!item) throw err('That sound is not in the library.', 404)
  const body = await readFile(path.join(process.cwd(), 'public/sounds', `${item.id}.mp3`))
  const h = createHash('sha1').update(`${userId}/${item.id}`).digest('hex')
  const key = [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20, 32)].join('-')
  const storage_path = `audio/${userId}/${key}--${safeName(item.name)}.mp3`
  await r2.send(new PutObjectCommand({ Bucket: R2_BUCKET, Key: storage_path, Body: body, ContentType: 'audio/mpeg' }))
  return { storage_path, url: await musicUrl(storage_path), duration_ms: Math.round(item.seconds * 1000), name: item.name }
}
