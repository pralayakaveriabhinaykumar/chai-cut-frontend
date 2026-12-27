// Words in a Pro edit (spec 008 stage 3). A Pro edit's captions are not the editor's captions: they are "type"
// graphics (the worker's typeset → scenes.html, one overlay per ~7 s, `overlays.graphic.spec.data.phrases`), each
// phrase a line of words with their own times (ms from the graphic's start). A fixed line keeps every timing; the
// export draws the edited graphic again (lib/graphics.ts redrawEditedGraphics).

export type TypeWord = { text: string; at: number; hero?: boolean }
export type TypePhrase = { at: number; until: number; words: TypeWord[]; [k: string]: unknown }
/** The graphic as overlays.graphic holds it (lib/shared/types.ts GraphicLayer) — only what the words need */
type Graphic = { edited?: boolean; behind?: boolean; spec?: { template?: string; data?: Record<string, unknown> } | null }
const phrasesOf = (g: Graphic | null | undefined): TypePhrase[] => {
  const p = g?.spec?.data?.phrases
  return Array.isArray(p) ? (p as TypePhrase[]) : []
}
type WithGraphic = { id: string; start_ms: number; end_ms?: number; source_offset_ms?: number | null; hidden?: boolean; graphic?: Graphic | null }

/** A Pro edit's captions (words in front of the speaker); a big word behind the head is a graphic, not a caption */
export function isCaptionGraphic(g: Graphic | null | undefined): boolean {
  return g?.spec?.template === 'type' && g.spec.data?.layer !== 'behind' && !g.behind
}

/** One caption line on the clip's timeline */
export type CaptionLine = { overlayId: string; phrase: number; startMs: number; endMs: number; text: string
  /** Where "go to this line" stops: its middle (the next line may be coming in near its end), not later than just
   *  after its last word comes in (some styles bring the words in one by one) */
  fullMs: number }

/** Every caption line of the clip, in time order (the words in front only: a big word behind the head is a graphic).
 *  A hidden caption graphic has none; one trimmed on the timeline only the lines still showing, cut to what shows. */
export function captionLines(overlays: WithGraphic[]): CaptionLine[] {
  const out: CaptionLine[] = []
  for (const o of overlays) {
    if (o.hidden || !isCaptionGraphic(o.graphic)) continue
    // (graphic time → clip time: the overlay plays its graphic from source_offset_ms)
    const shift = o.start_ms - (o.source_offset_ms ?? 0)
    const end = o.end_ms ?? Infinity
    phrasesOf(o.graphic).forEach((p, i) => {
      const startMs = Math.max(o.start_ms, shift + p.at), endMs = Math.min(end, shift + p.until)
      if (endMs <= startMs) return
      const lastIn = Math.max(p.at, ...p.words.map(w => Number(w.at) || 0))
      const fullMs = Math.max(startMs, Math.min(Math.round((startMs + endMs) / 2), shift + lastIn + 200))
      out.push({ overlayId: o.id, phrase: i, startMs, endMs, text: p.words.map(w => w.text).join(' ').trim(), fullMs })
    })
  }
  return out.sort((a, b) => a.startMs - b.startMs || a.phrase - b.phrase)
}

/** The line showing at `ms` (none between lines) */
export function lineAt(lines: CaptionLine[], ms: number): CaptionLine | null {
  return lines.find(l => ms >= l.startMs && ms < l.endMs) ?? null
}

/** A line retyped: word k keeps word k's time and emphasis; extra words take the last word's time; fewer drop the rest */
export function retypePhrase(p: TypePhrase, text: string): TypePhrase {
  const typed = text.trim().split(/\s+/).filter(Boolean)
  const old = p.words.length ? p.words : [{ text: '', at: p.at }]
  const words = (typed.length ? typed : ['']).map((t, k) => {
    const src = old[Math.min(k, old.length - 1)]
    return { ...src, text: t, at: src.at, hero: k < old.length ? !!src.hero : false }
  })
  return { ...p, words }
}

/** The graphic with line `phrase` retyped, marked edited (so the export draws it again); the original is untouched */
export function setLineText<G extends Graphic>(g: G, phrase: number, text: string): G {
  const phrases = [...phrasesOf(g)]
  if (!phrases[phrase]) return g
  phrases[phrase] = retypePhrase(phrases[phrase], text)
  return { ...g, edited: true, spec: { ...g.spec, data: { ...g.spec!.data, phrases } } }
}
