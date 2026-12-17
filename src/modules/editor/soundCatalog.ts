import list from './soundLibrary.json'

/**
 * The sound library in the Music tool (SoundLibrary.tsx): our own checked sounds, every one CC0 (free for
 * business use, no credit needed). The files are public/sounds/<id>.mp3; soundLibrary.json (the list) and
 * soundLibrary.licences.csv (where each one is from) are written by sound-library/_tools/build_library.py.
 */

export type SoundKind = 'music' | 'sfx'

export interface SoundItem {
  /** Made from where the sound is from (fs- Freesound, kn- Kenney, hk- the hook kit): never changes */
  id: string
  name: string
  kind: SoundKind
  group: string
  seconds: number
  /** Extra words the search finds it by */
  words: string
  /** Its shape: 36 heights, 4–99 */
  wave: number[]
}

export const SOUNDS = list as SoundItem[]

export const SOUND_TABS: { kind: SoundKind; label: string }[] = [
  { kind: 'music', label: 'Music' },
  { kind: 'sfx', label: 'Effects' },
]

/** The groups of each tab, in the order they show (music: by mood) */
export const SOUND_GROUPS: Record<SoundKind, { id: string; label: string }[]> = {
  music: [
    { id: 'upbeat', label: 'Upbeat' },
    { id: 'hype', label: 'Hype' },
    { id: 'lofi', label: 'Lo-fi' },
    { id: 'funny', label: 'Funny' },
    { id: 'emotional', label: 'Emotional' },
    { id: 'inspiring', label: 'Inspiring' },
    { id: 'cinematic', label: 'Cinematic' },
    { id: 'suspense', label: 'Suspense' },
  ],
  sfx: [
    { id: 'funny', label: 'Funny' },
    { id: 'reactions', label: 'Reactions' },
    { id: 'transitions', label: 'Transitions' },
    { id: 'pops', label: 'Pops & dings' },
    { id: 'impact', label: 'Impact' },
    { id: 'glitch', label: 'Glitch & game' },
    { id: 'suspense', label: 'Suspense' },
    { id: 'camera', label: 'Camera & typing' },
    { id: 'money', label: 'Money' },
    { id: 'nature', label: 'Nature & more' },
  ],
}

export const soundUrl = (id: string) => `/sounds/${id}.mp3`

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
const haystack = new Map(SOUNDS.map(s => {
  const group = SOUND_GROUPS[s.kind].find(g => g.id === s.group)?.label ?? ''
  return [s.id, ` ${plain(`${s.name} ${s.words} ${group}`)} `] as const
}))

/** The sounds with every typed word at the start of one of theirs; a match in the name comes first */
export function findSounds(sounds: SoundItem[], typed: string): SoundItem[] {
  const words = plain(typed).split(' ').filter(Boolean)
  if (!words.length) return sounds
  const inName = (s: SoundItem) => words.every(w => ` ${plain(s.name)}`.includes(` ${w}`))
  const hits = sounds.filter(s => words.every(w => haystack.get(s.id)!.includes(` ${w}`)))
  return [...hits.filter(inName), ...hits.filter(s => !inName(s))]
}

/**
 * What a sound of each kind is added with. A song keeps the usual defaults (a gentle level, ducked
 * under speech, faded in and out); a short sound doesn't: the 0.5 s fades would swallow it and
 * ducking would mute it whenever someone talks.
 */
export const SOUND_DEFAULTS: Record<SoundKind, { volume: number; duck_under_speech: boolean; fade_in: boolean; fade_out: boolean }> = {
  music: { volume: 0.5, duck_under_speech: true, fade_in: true, fade_out: true },
  sfx: { volume: 0.9, duck_under_speech: false, fade_in: false, fade_out: false },
}

/** Clips made in 2026 with the old Freesound search: a CC BY sound has this at the end of its name (the author is in front of it) */
export const CC_BY_SUFFIX = 'CC-BY'
