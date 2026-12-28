// Files picked in the Pro edit chat: which are taken, and what is said about the rest.
import { isVoiceFile } from '@/lib/shared/constants'

const isVideo = (f: { name: string; type: string }) => f.type.startsWith('video/') || /\.(mp4|mov|m4v|webm|mkv)$/i.test(f.name)
/** voice: a sound file is taken too (a voiceover) */
export function sortPicked<F extends { name: string; type: string }>(files: F[], voice: boolean): { take: F[]; skipped: string[] } {
  const ok = (f: F) => isVideo(f) || (voice && isVoiceFile(f.name, f.type))
  return { take: files.filter(ok), skipped: files.filter(f => !ok(f)).map(f => f.name) }
}
/** Null: they all fit in one edit */
export const tooMany = (n: number, most: number) => n > most ? `One edit takes up to ${most} clips, and this would be ${n}. Take ${n - most} out.` : null
