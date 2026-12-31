// Clean sound (SOUND_ENHANCE=on): what the page and the server say to each other. The worker's lib/cleanSound.ts keeps it on the clip
export type CleanStrength = 'light' | 'normal' | 'strong'
export const STRENGTHS: { id: CleanStrength; name: string; says: string }[] = [
  { id: 'light', name: 'Light', says: 'Takes a little off. The place you are in is still heard.' },
  { id: 'normal', name: 'Normal', says: 'Right for most clips.' },
  { id: 'strong', name: 'Strong', says: 'For a loud fan, AC or street. The voice may sound a little drier.' },
]
/** Every step the cleaner has (the worker's python/clean_sound.py STEPS), as the panel names them */
export type CleanStep = 'noise' | 'echo' | 'hum' | 'pops' | 'sharp' | 'even' | 'level' | 'voice_only'
export const STEPS: { id: CleanStep; name: string; says: string }[] = [
  { id: 'noise', name: 'Remove noise', says: 'Fan, AC, traffic and hiss behind the voice. Music and laughter stay.' },
  { id: 'echo', name: 'Reduce echo', says: 'The ring of an empty room.' },
  { id: 'hum', name: 'Remove hum', says: 'The low buzz of mains power.' },
  { id: 'pops', name: 'Soften pops', says: 'Breath thumps on “p” and “b”, and clicks.' },
  { id: 'sharp', name: 'Soften harsh “s”', says: 'Hissing “s” and “sh” sounds.' },
  { id: 'even', name: 'Even out voices', says: 'Quiet people and quiet parts come up to the rest.' },
  { id: 'level', name: 'Set reel loudness', says: 'As loud as other reels play.' },
  { id: 'voice_only', name: 'Voice only', says: 'Takes out music, laughter and everything else behind the voice.' },
]
export interface CleanVersion { id: string; steps: CleanStep[]; strength: CleanStrength; said: string[]; start_ms: number; end_ms: number }
export interface CleanSoundView {
  run: { id: string; status: 'queued' | 'running' | 'done' | 'failed'; step: string | null; changed: boolean | null; said: string[]; error: string | null } | null
  /** The cleaned file the clip plays (start_ms, end_ms: the video's own time); null: its own sound */
  sound: (CleanVersion & { url: string; before_lufs: number | null; after_lufs: number | null }) | null
  /** The versions in the order they were put on, and how many of them are on (0: the original). kept: every one made, on or not */
  trail: CleanVersion[]; at: number; kept: CleanVersion[]
  /** What this clip needs and why; null: not listened to yet */
  measure: { status: 'queued' | 'running' | 'done' | 'failed'; strength: CleanStrength; steps: { id: CleanStep; suggested: boolean; why: string | null }[]; nothing: string; error: string | null } | null
  /** Credits a press that makes a new sound costs. null: nothing */
  price: number | null
}
/** Whether the clip now reaches past what was cleaned (it was made longer since): that part plays as recorded */
export const reachesPast = (s: { start_ms: number; end_ms: number }, clip: { start_ms: number; end_ms: number }) =>
  clip.start_ms < s.start_ms - 50 || clip.end_ms > s.end_ms + 50
