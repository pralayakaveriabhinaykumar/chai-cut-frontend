// Clean sound (SOUND_ENHANCE=on): what the page and the server say to each other. The worker's lib/cleanSound.ts keeps it on the clip
export type CleanStrength = 'light' | 'normal' | 'strong'
export const STRENGTHS: { id: CleanStrength; name: string; says: string }[] = [
  { id: 'light', name: 'Light', says: 'Takes a little off. The place you are in is still heard.' },
  { id: 'normal', name: 'Normal', says: 'Right for most clips.' },
  { id: 'strong', name: 'Strong', says: 'For a loud fan, AC or street. The voice may sound a little drier.' },
]
export interface CleanSoundView {
  run: { id: string; status: 'queued' | 'running' | 'done' | 'failed'; step: string | null; strength: CleanStrength; voice_only: boolean; changed: boolean | null; said: string[]; error: string | null } | null
  /** The cleaned file, and whether the clip plays it (start_ms, end_ms: the video's own time) */
  sound: { id: string; url: string; on: boolean; start_ms: number; end_ms: number; strength: CleanStrength; voice_only: boolean; said: string[]; before_lufs: number | null; after_lufs: number | null } | null
}
/** Whether the clip now reaches past what was cleaned (it was made longer since): that part plays as recorded */
export const reachesPast = (s: { start_ms: number; end_ms: number }, clip: { start_ms: number; end_ms: number }) =>
  clip.start_ms < s.start_ms - 50 || clip.end_ms > s.end_ms + 50
