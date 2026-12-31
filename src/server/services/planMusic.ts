/**
 * SONG_PICKS=on (with the brief and TALK_SONG): the plan card has a Music part of its own. Their song first, then up to three real songs
 * by name that would suit (the worker's brief.tunes: names only, the creator has the file), then the library's music behind "No song yet?".
 * Pure: what the card is told of the plan. The song itself is put into the plan by proEditSong.ts.
 */
import { proBriefOn, songFor, talkSongOn } from './proEdit'

export const songPicksOn = () => proBriefOn() && talkSongOn() && (process.env.SONG_PICKS ?? '').trim().toLowerCase() === 'on'

export interface Tune { title: string; by: string; film?: string; why: string }
/** beat: cut to it. voice: low, under what is said. dance: what they dance to leads, unless they put a song in its place */
export type Plays = 'beat' | 'voice' | 'dance'
export interface SongFit { line: string; try?: string }
export interface PlanMusic {
  plays: Plays
  /** Theirs, in this plan. line: what is done with it */ song: { name: string; line: string; fit?: SongFit; /** The worker is listening to it: how it fits comes in a moment, or not at all */ hearing?: true } | null
  /** What is heard when they add nothing */ now: string
  tunes: Tune[]
}
/** What the worker saved with the brief, as far as it is read here. song_changed: ours, their song was put in or taken out after this plan was made */
interface Saved { plan?: { type?: string; music?: string; own_sound?: string } | null; says?: { label: string; text: string }[]; tunes?: { picks?: unknown } | null; song_fit?: { line?: unknown; try?: unknown } | null; song_changed?: boolean }

const line = (v: unknown, n: number) => [...(typeof v === 'string' ? v : '').replace(/[\s\p{Cc}]+/gu, ' ').trim()].slice(0, n).join('')

/** Does the worker say how a song suits this kind of edit? (its lib/songFit.ts) */
export const judged = (plan: Saved['plan']) => !['talking head', 'tutorial or screen recording'].includes(plan?.type ?? 'talking head')
/** Null: a kind of edit that takes no song of theirs, or a plan that does not say its kind */
export function playsIn(plan: Saved['plan']): Plays | null {
  const type = plan?.type
  if (!type) return null
  if (type === 'talking head') return songFor(undefined) ? 'voice' : null
  if (!songFor('music')) return null
  // (told in their own words)
  if (type === 'vlog' || (type === 'product, food or place' && plan!.own_sound === 'leads')) return 'voice'
  if (type === 'dance or performance') return plan!.music === 'none' && plan!.own_sound !== 'off' ? 'dance' : 'beat'
  return ['voiceover with footage', 'tutorial or screen recording'].includes(type) ? 'voice' : 'beat'
}
const HOW: Record<Plays, string> = {
  beat: 'Your reel is cut to its beat.', voice: 'It plays low, under what is said.',
  dance: 'It plays in place of the sound they dance or perform to. The steps may not match it.',
}

/** Undefined: the card is the one without this part */
export function planMusic(b: Saved | null | undefined, start: { song_key?: string; song_name?: string } | null | undefined): PlanMusic | undefined {
  const plays = songPicksOn() ? playsIn(b?.plan) : null
  if (!b || !plays) return undefined
  const said = line(b.says?.find(s => s.label === 'Music')?.text, 400), theirs = /\byour song\b/i.test(said), none = b.plan!.music === 'none'
  const kind = line(b.plan!.music, 20)
  const now = said && !theirs ? said : plays === 'dance' ? 'The sound they dance or perform to' : none || !kind ? 'No added music' : `${kind[0].toUpperCase()}${kind.slice(1)} music from our library`
  if (!start?.song_key) {
    const picks = (Array.isArray(b.tunes?.picks) ? b.tunes.picks : []) as Record<string, unknown>[]
    return { plays, song: null, now, tunes: picks.map(p => ({ title: line(p?.title, 80), by: line(p?.by, 80), film: line(p?.film, 80) || undefined, why: line(p?.why, 160) })).filter(p => p.title && p.by).slice(0, 3) }
  }
  const how = !b.song_changed && theirs ? said : HOW[plays]
  const fit = line(b.song_fit?.line, 240), other = line(b.song_fit?.try, 200)
  return { plays, song: { name: line(start.song_name, 80) || 'Your song', line: how, ...(fit ? { fit: { line: fit, ...(other ? { try: other } : {}) } } : b.song_changed && judged(b.plan) ? { hearing: true as const } : {}) }, now, tunes: [] }
}

/** The worker's words for a named song it does not have (its lib/planCannot.ts LIMITS.song): no longer so once they sent theirs */
export const lacksSong = (c: { why: string }) => /^I do not have that song\b/.test(c.why)

/** The words of a message that is only a song (proEditMore.ts, proEditChat.ts say the same) */
export const USE = 'Use my song.'
/** The messages of a plan, the newest first, with those words among them or not */
export const withUse = (turns: string[], use: boolean, after = 0): string[] => { const t = turns.filter(x => x && x !== USE); return use ? [...t.slice(0, after), USE, ...t.slice(after)] : t }
