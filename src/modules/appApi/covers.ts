import type { z } from 'zod'
import { addThumbnailPhoto, coverDownloaded, getThumbnails, makeThumbnails, saveThumbnail, setThumbnailLang } from '@/server/services/thumbnails'
import { cleanChoice } from '@/modules/thumbnail/types'
import type { CoverBody, SaveCoverBody } from './contract'
import { ID, notFound } from './edit'

// The phone's covers: the website's own service (it answers 404 for somebody else's clip: covers.test.ts)
const known = (clipId: string) => { if (!ID.test(clipId)) throw notFound() }

export async function cover(userId: string, clipId: string) {
  known(clipId)
  return { cover: (await getThumbnails(userId, [clipId]))[0] }
}
export async function coverDo(userId: string, clipId: string, b: z.infer<typeof CoverBody>) {
  known(clipId)
  // (the answer to "make" says what the covers' own state doesn't: no captions to take the words from)
  if (b.do === 'make') return { cover: (await makeThumbnails(userId, [clipId], b.again, b.text, b.lang))[0] }
  if (b.do === 'language') return { cover: await setThumbnailLang(userId, clipId, b.lang) }
  await coverDownloaded(userId, clipId, b.style)
  return cover(userId, clipId)
}
export async function saveCover(userId: string, clipId: string, b: z.infer<typeof SaveCoverBody>) {
  known(clipId)
  // (`kept` false: it was for covers made again since. What is kept: the phone tells by it whether the website changed the cover since)
  return { ...await saveThumbnail(userId, clipId, { ...b.choice, set: b.set }), choice: cleanChoice(b.choice, clipId) }
}
export async function coverPhoto(userId: string, clipId: string, file: File) {
  known(clipId)
  return addThumbnailPhoto(userId, clipId, file.type, await file.arrayBuffer())
}
