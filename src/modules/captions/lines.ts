// How captions break into lines, how many words a line has and where they sit: the same for the website's preview and the phone app's
import type { CaptionStyle, TranscriptWord } from '@chai-cut/shared'
import { CREATOR_DEFAULT_Y } from './creator'
import { templateOf } from './templates'

const CAPTION_MAX_WORDS = 5
const CAPTION_GAP_MS = 300

// Tag words whose timestamps were estimated from a phrase-level Sarvam token.
export type FlatWord = TranscriptWord & { _est?: true }

export function buildCaptionChunks(words: TranscriptWord[], maxWords = CAPTION_MAX_WORDS): FlatWord[][] {
  if (words.length === 0) return []
  const sorted = [...words].sort((a, b) => a.start_ms - b.start_ms)
  const chunks: FlatWord[][] = []
  let wordChunk: FlatWord[] = []   // accumulator for genuine single-word tokens

  const flushWordChunk = () => {
    if (wordChunk.length > 0) { chunks.push(wordChunk); wordChunk = [] }
  }

  for (const w of sorted) {
    const parts = w.word.trim().split(/\s+/).filter(Boolean)
    // Line rules use the original word (romanizing can turn one word into two, e.g. "opium ni"),
    // matching render.py _group_sentences so the preview and the download break lines alike
    const source = (w as TranscriptWord & { source_word?: string }).source_word ?? w.word

    if (source.trim().split(/\s+/).length <= 1) {
      // Real word-level token — group up to CAPTION_MAX_WORDS together.
      const prev = wordChunk[wordChunk.length - 1]
      const gap = prev ? w.start_ms - prev.end_ms : 0
      // A different speaker always starts a new line (never mix two people's words)
      const speakerChange = !!prev && prev.speaker_id != null && w.speaker_id != null && prev.speaker_id !== w.speaker_id
      if (wordChunk.length >= maxWords || (prev && gap > CAPTION_GAP_MS) || speakerChange) {
        flushWordChunk()
      }
      wordChunk.push(w)
      // End the line at a sentence end — same rule as the renderer (render.py _group_sentences),
      // so the preview doesn't carry the next sentence's first words on the current line
      if (/[.!?।]$/.test(source.trim())) flushWordChunk()
    } else {
      // Phrase-level token (Sarvam returned a multi-word "word").
      // Split into display chunks and divide the phrase's actual time evenly
      // across those chunks — so chunk boundaries stay anchored to the real
      // phrase start/end instead of drifting with character-count estimates.
      flushWordChunk()

      const numDisplayChunks = Math.ceil(parts.length / maxWords)
      const phraseDurMs = w.end_ms - w.start_ms
      const chunkDurMs = phraseDurMs / numDisplayChunks

      for (let ci = 0; ci < numDisplayChunks; ci++) {
        const chunkWords = parts.slice(ci * maxWords, (ci + 1) * maxWords)
        const chunkStartMs = Math.round(w.start_ms + ci * chunkDurMs)
        const chunkEndMs = ci === numDisplayChunks - 1
          ? w.end_ms
          : Math.round(w.start_ms + (ci + 1) * chunkDurMs)
        const wordDurMs = (chunkEndMs - chunkStartMs) / chunkWords.length

        chunks.push(
          chunkWords.map((word, wi) => ({
            ...w,
            word,
            start_ms: Math.round(chunkStartMs + wi * wordDurMs),
            end_ms: wi === chunkWords.length - 1
              ? chunkEndMs
              : Math.round(chunkStartMs + (wi + 1) * wordDurMs),
            _est: true,
          } as FlatWord))
        )
      }
    }
  }
  flushWordChunk()

  // Line end — same rule as render.py _write_ass: hold 200 ms after the last word, bridge
  // gaps under 500 ms to the next line, never overlap it. Larger gaps are real pauses and
  // stay empty. Copies the word (never mutate: words are shared with editor state).
  for (let i = 0; i < chunks.length; i++) {
    const last = chunks[i][chunks[i].length - 1]
    const nextStart = chunks[i + 1]?.[0].start_ms
    let end = last.end_ms + 200
    if (nextStart !== undefined) {
      if (nextStart - last.end_ms < 500) end = nextStart
      end = Math.min(end, nextStart)
    }
    // (cut short too: a word whose end runs on past the next line — a leftover from an earlier
    // reading — would hold its line on screen over the next ones)
    if (end !== last.end_ms) chunks[i][chunks[i].length - 1] = { ...last, end_ms: Math.max(last.start_ms, end) }
  }

  return chunks
}

/**
 * Where captions sit when they haven't been moved (position_y unset), as each look draws them: a
 * Creator style's own place (Behind near the top…), "One word" in the middle, the rest near the
 * bottom. The box that moves them starts from here, so they stay under the pointer.
 */
export function captionDefaultY(style: Partial<CaptionStyle>): number {
  const tpl = templateOf(style)
  if (tpl?.look) return CREATOR_DEFAULT_Y[tpl.look]
  return (tpl ? tpl.base : style.animation) === 'word' ? 0.5 : 0.84
}

/** Words per caption line for a style (render.py _preset_events uses the same rule) */
export function captionWordsPerLine(style: Partial<CaptionStyle>) {
  const tpl = templateOf(style)
  if (!tpl && style.animation === 'word') return 1
  if (style.words_per_line) return Math.max(1, Math.min(8, style.words_per_line))
  if (tpl) return tpl.perLine
  return style.animation === 'highlight' || style.animation === 'hormozi' ? 3 : CAPTION_MAX_WORDS
}
