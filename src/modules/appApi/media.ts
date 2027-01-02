import type { z } from 'zod'
import { deleteMedia, listMedia, nameFromKey } from '@/server/services/media'
import { uploadMusic } from '@/server/services/music'
import { uploadOverlay } from '@/server/services/overlays'
import { importSound, listSounds, soundPlayUrl } from '@/server/services/soundLibrary'
import { listBrandKits } from '@/server/services/brandKits'
import { roundPhoto, storedPicture, templateIcon } from '@/server/services/templateAssets'
import type { MediaFile, Sounds, TemplatePictureBody } from './contract'

const no = (message: string, status: number) => Object.assign(new Error(message), { status, code: status === 413 ? 'too_large' : 'bad_request' })
export const MAX_PHOTO = 15 * 1024 * 1024
/** What the picture itself says it is: the export can't draw others (an iPhone's HEIC), whatever they are called */
const PICTURES: [RegExp, string, string][] = [[/^\xff\xd8\xff/, 'jpg', 'image/jpeg'], [/^\x89PNG\r\n/, 'png', 'image/png'], [/^RIFF[\s\S]{4}WEBP/, 'webp', 'image/webp']]

/** Everything of theirs that can go on a clip: videos put in before, photos, songs */
export async function myMedia(userId: string): Promise<z.infer<typeof MediaFile>[]> {
  return (await listMedia(userId)).map(m => ({ kind: m.kind, id: m.id, name: m.name, url: m.url, durationMs: m.duration_ms }))
}
export async function addFile(userId: string, kind: unknown, file: File): Promise<z.infer<typeof MediaFile>> {
  if (kind === 'audio') { const r = await uploadMusic(userId, file); return { kind, id: r.storage_path, name: nameFromKey(r.storage_path, 'Audio'), url: r.url, durationMs: null } }
  if (kind !== 'image') throw no('Choose a photo or a song', 400)
  const is = await pictureKind(file)
  const r = await uploadOverlay(userId, new File([file], `${file.name.replace(/\.[^.]*$/, '') || 'Photo'}.${is[1]}`, { type: is[2] }))
  return { kind, id: r.storage_path, name: nameFromKey(r.storage_path, 'Photo'), url: r.preview_url, durationMs: null }
}
async function pictureKind(file: File) {
  if (file.size > MAX_PHOTO) throw no('Photos can be up to 15 MB.', 413)
  const head = await file.slice(0, 16).arrayBuffer(), is = PICTURES.find(([p]) => p.test(Buffer.from(head).toString('latin1')))
  if (!is) throw no('Choose a JPG, PNG or WebP picture.', 400)
  return is
}
/** The Templates tool's pictures, as the website makes them (api/templates/assets) */
const pic = (r: { storage_path: string; preview_url: string }) => ({ path: r.storage_path, url: r.preview_url })
export async function templatePicture(userId: string, b: z.infer<typeof TemplatePictureBody>) {
  if ('icon' in b) return pic(await templateIcon(b.icon))
  const logo = (await listBrandKits(userId)).kits.find(k => k.id === b.kit)?.data.logo.path
  if (!logo) throw Object.assign(new Error('That brand kit has no logo.'), { status: 404, code: 'not_found' })
  return pic(await roundPhoto(userId, await storedPicture(logo), 'contain'))
}
export async function templatePhoto(userId: string, file: File) {
  await pictureKind(file)
  // (says it is a picture, and isn't one that can be read)
  return pic(await roundPhoto(userId, Buffer.from(await file.arrayBuffer()), 'cover').catch(e => { throw /input|unsupported|corrupt|pixel/i.test(String(e?.message)) ? no('That photo can’t be opened. Choose another one.', 400) : e }))
}
export const removeFile = (userId: string, kind: string, id: string) => deleteMedia(userId, kind, id)

/** The sound library, each with a link to listen to */
export async function sounds(site: string): Promise<z.infer<typeof Sounds>> {
  return { sounds: await Promise.all((await listSounds()).map(async s => ({ id: s.id, name: s.name, kind: s.kind, group: s.group, seconds: s.seconds, words: s.words ?? null, url: new URL(await soundPlayUrl(s.id), site).href }))) }
}
export async function takeSound(userId: string, id: string): Promise<z.infer<typeof MediaFile>> {
  const r = await importSound(userId, id)
  return { kind: 'audio', id: r.storage_path, name: r.name, url: r.url, durationMs: r.duration_ms }
}
