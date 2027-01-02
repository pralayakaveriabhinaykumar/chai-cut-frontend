// How much footage one Pro edit takes (PRO_EDIT_MAX_MINUTES, in minutes; not set or 0: no limit). The same for the page and the server;
// the worker's jobs/footage_limit.ts is the last guard and says the same sentences: keep them in step.
import { VOICE_EXTENSIONS } from '@/lib/shared/constants'

export interface Footage { /** Not known yet: adds nothing (the worker measures it before anything is paid) */ ms: number | null | undefined; /** A sound file, the voiceover: counted apart */ sound?: boolean }
/** Null: no limit */
export function maxMinutes(setting: string | undefined): number | null {
  const n = Number((setting ?? '').trim())
  return Number.isFinite(n) && n > 0 ? n : null
}
export const isSound = (key: string | null | undefined) => VOICE_EXTENSIONS.includes(/\.[a-z0-9]+$/i.exec(key ?? '')?.[0].toLowerCase() ?? '')

function lengthSaid(seconds: number, exact: boolean): string {
  const h = Math.floor(seconds / 3600), m = Math.floor(seconds % 3600 / 60), s = Math.floor(seconds % 60), n = (k: number, what: string) => k ? `${k} ${what}${k === 1 ? '' : 's'}` : ''
  return [n(h, 'hour'), n(m, 'minute'), exact || seconds < 60 ? n(s, 'second') : ''].filter(Boolean).join(' ')
}
/** Null: it fits */
export function tooMuchFootage(clips: Footage[], most: number | null): string | null {
  if (!most) return null
  const sum = (sound: boolean) => Math.floor(clips.reduce((a, c) => a + (!!c.sound === sound ? c.ms || 0 : 0), 0) / 1000), limit = most * 60
  // (just over: to the second, so that it never says "10 minutes" is more than "10 minutes")
  const said = (s: number) => lengthSaid(s, s - limit < 60), up = lengthSaid(limit, true), film = sum(false), voice = sum(true)
  if (film > limit) return `Your footage is ${said(film)} long and one Pro edit takes up to ${up}. Use Make my clips first, then Pro edit the best clip.`
  if (voice > limit) return `Your voiceover is ${said(voice)} long and one Pro edit takes a voiceover of up to ${up}. Send a shorter voiceover.`
  return null
}
/** What a new edit would be made of: the clips chosen, and the files still on their way up */
export const chosenFootage = (attached: string[], videos: { id: string; duration_ms: number | null; sound?: boolean }[], coming: Footage[] = []): Footage[] =>
  [...videos.filter(v => attached.includes(v.id)).map(v => ({ ms: v.duration_ms, sound: v.sound })), ...coming]
