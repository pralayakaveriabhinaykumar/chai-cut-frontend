// Words in a Pro edit (spec 008 stage 3). A Pro edit's captions are not the editor's captions: they are "type"
// graphics (the worker's typeset → scenes.html, one overlay per ~7 s, `overlays.graphic.spec.data.phrases`), each
// phrase a line of words with their own times (ms from the graphic's start). A fixed line keeps every timing; the
// export draws the edited graphic again (lib/graphics.ts redrawEditedGraphics).

export type TypeWord = { text: string; at: number; hero?: boolean }
export type TypePhrase = { at: number; until: number; words: TypeWord[]; [k: string]: unknown }
type Graphic = { edited?: boolean; spec?: { template?: string; data?: { layer?: string; phrases?: TypePhrase[]; [k: string]: unknown }; [k: string]: unknown }; [k: string]: unknown }
type WithGraphic = { id: string; start_ms: number; graphic?: Graphic | null }

/** One caption line on the clip's timeline */
export type CaptionLine = { overlayId: string; phrase: number; startMs: number; endMs: number; text: string }

/** Every caption line of the clip, in time order (the words in front only: a big word behind the head is a graphic) */
export function captionLines(overlays: WithGraphic[]): CaptionLine[] {
  const out: CaptionLine[] = []
  for (const o of overlays) {
    const spec = o.graphic?.spec
    if (spec?.template !== 'type' || spec.data?.layer === 'behind') continue
    ;(spec.data?.phrases ?? []).forEach((p, i) => out.push({
      overlayId: o.id, phrase: i, startMs: o.start_ms + p.at, endMs: o.start_ms + p.until,
      text: p.words.map(w => w.text).join(' ').trim(),
    }))
  }
  return out.sort((a, b) => a.startMs - b.startMs || a.phrase - b.phrase)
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
  const phrases = [...(g.spec?.data?.phrases ?? [])]
  if (!phrases[phrase]) return g
  phrases[phrase] = retypePhrase(phrases[phrase], text)
  return { ...g, edited: true, spec: { ...g.spec, data: { ...g.spec!.data, phrases } } }
}
