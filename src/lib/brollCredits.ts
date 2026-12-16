import type { FrameSettings } from '@chai-cut/shared'

/**
 * Make my clips' B-roll photos from Wikimedia Commons (2026-12-14) ask for a credit; it goes in the
 * clip's post caption, as "Photo: Author · CC BY-SA 4.0 · Wikimedia Commons" on its own line (user,
 * 2026-12-14: in the post, the video stays clean). The worker writes it when it makes the clip
 * (lib/broll.ts brollCredits / withCredits — the same line); the website keeps it right when the photo
 * is swapped in the editor or the post text is written again.
 */

/** A credit line this feature writes (only these are ever taken out again) */
// (Unsplash's too, 2026-12-16: "Photo: Name · Unsplash")
const CREDIT_LINE = /^Photo: .+ · (Wikimedia Commons|Unsplash)$/

/** The credit lines of the Commons photos the clip's B-roll shows, each once, in time order */
export function brollPhotoCredits(segments: Array<{ start_ms?: number; frame?: FrameSettings | null }>): string[] {
  const out: string[] = []
  for (const s of [...segments].sort((a, b) => (a.start_ms ?? 0) - (b.start_ms ?? 0))) {
    for (const it of s.frame?.items ?? []) {
      if (it.kind !== 'photo' || it.hidden || !it.broll) continue
      const credit = it.broll.alts[it.broll.at]?.credit
      const line = credit ? `Photo: ${credit}` : ''
      if (line && CREDIT_LINE.test(line) && !out.includes(line)) out.push(line)
    }
  }
  return out
}

/**
 * The post caption with exactly these credit lines: ones for photos no longer shown go, missing ones are
 * added at the end (after a blank line); the rest of the caption is left as it is
 */
export function syncPhotoCredits(caption: string | null | undefined, credits: string[]): string | null {
  const lines = (caption ?? '').split('\n')
  const kept = lines.filter(l => !CREDIT_LINE.test(l.trim()) || credits.includes(l.trim()))
  const have = new Set(kept.map(l => l.trim()))
  const missing = credits.filter(c => !have.has(c))
  let text = kept.join('\n').replace(/\n{3,}/g, '\n\n').replace(/\s+$/, '')
  // (after the credits already there, on the next line; else after a blank line)
  if (missing.length) text = !text ? missing.join('\n') : `${text}${CREDIT_LINE.test(text.split('\n').pop()!.trim()) ? '\n' : '\n\n'}${missing.join('\n')}`
  return text || (caption == null ? null : '')
}
