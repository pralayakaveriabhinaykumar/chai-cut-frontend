// Spec 012 (a hook needs the clip's captions first). One rule for "does this clip have speech", used by both the
// editor and the server, plus the captions card and the after-captions decision. Pure: no DB, no React.

export const CAPTIONS_FIRST_MESSAGE = 'Get captions first. The hook needs them.'
export const NO_SPEECH_MESSAGE = 'This clip has no speech, so it can\'t get a hook.'

/** A word belongs to the clip when it STARTS inside [start, end). A word that starts before the clip, or right at
 *  its end, belongs to the clip next to it. The editor loads words from a wider window around the clip, so the
 *  window alone never means "this clip has words". */
export function wordsInClip(words: ReadonlyArray<{ start_ms: number }>, start: number, end: number): boolean {
  return words.some((w) => w.start_ms >= start && w.start_ms < end)
}

/** The clip's speech was read when the whole video was transcribed, or when a finished captions job covered the
 *  whole clip (a job with no range read the whole video). Then "no words" means "no speech", not "no captions yet". */
export function clipWasRead(a: {
  whole: boolean
  jobs: ReadonlyArray<{ start: number | null; end: number | null }>
  start: number
  end: number
}): boolean {
  if (a.whole) return true
  return a.jobs.some((j) => (j.start == null && j.end == null) || (j.start != null && j.end != null && j.start <= a.start && j.end >= a.end))
}

export type CaptionsState = 'ok' | 'none' | 'no_speech'

export function captionsState(a: { hasWords: boolean; read: boolean }): CaptionsState {
  if (a.hasWords) return 'ok'
  return a.read ? 'no_speech' : 'none'
}

export type CaptionsCard = { kind: 'go' | 'short' | 'free'; total: number | null; short: number }

/** The "Captions needed first" card. Free plan → plans (captions are a paid feature). With prices off (null) there's
 *  nothing to add up, so it simply goes. With the balance not loaded yet it goes too, and the server still checks. */
export function captionsCard(a: { freePlan: boolean; balance: number | null; captionPrice: number | null; hookPrice: number }): CaptionsCard {
  if (a.freePlan) return { kind: 'free', total: null, short: 0 }
  if (a.captionPrice == null) return { kind: 'go', total: null, short: 0 }
  const total = a.captionPrice + a.hookPrice
  if (a.balance != null && a.balance < total) return { kind: 'short', total, short: total - a.balance }
  return { kind: 'go', total, short: 0 }
}

/** After "Get captions + make hook": the hook starts only when the captions finished AND found words inside the
 *  clip. Otherwise no hook is made (and none is charged). */
export function afterCaptions(a: { error: string | null; hasWords: boolean }): { start: true } | { start: false; message: string } {
  if (a.error) return { start: false, message: a.error }
  if (!a.hasWords) return { start: false, message: NO_SPEECH_MESSAGE }
  return { start: true }
}
