/**
 * Effects & styles: the pro edit's motion graphics, for any project (14 Dec 2026). Each style is one of the pro edit
 * renderer's templates (public/scenes/scenes.html) with words to start from; a look (public/scenes/looks.json — the
 * pro edit's own, copied by scripts/sync-scenes.mjs) gives it colours, fonts, shape and motion. Added, it is a graphic
 * like a pro edit's (overlays.graphic): changed in the Graphic panel, shown live, drawn by the worker at export.
 */
import type { GraphicLayer, GraphicScene, Overlay } from './types'

export interface GraphicStyle {
  id: string
  name: string
  /** What it is for, in a few words */
  hint: string
  group: 'Cards' | 'Labels' | 'Words' | 'Calls to action' | 'Frames'
  template: string
  data: Record<string, unknown>
  ms: number
  /** Laid behind the speaker (the person is cut out over it) */
  behind?: boolean
}

export const GRAPHIC_STYLES: GraphicStyle[] = [
  { id: 'two_cards', name: 'Two cards', hint: 'Before / after, A vs B, two numbers', group: 'Cards', template: 'card_pair', ms: 3000,
    data: { items: [{ label: 'BEFORE', title: 'The old way', value: '2 hrs', at_ms: 0 }, { label: 'AFTER', title: 'With this', value: '10 min', at_ms: 400 }], accent: 1, position: 'bottom' } },
  { id: 'two_cards_power', name: 'Power word', hint: 'One word that breaks out of its card', group: 'Cards', template: 'card_pair', ms: 3000,
    data: { items: [{ label: 'PRODUCT', title: 'Strong quality', value: '100%', at_ms: 0 }, { label: 'MARKETING', title: 'Influencer boost', value: 'UNSTOPPABLE', break_out: true, at_ms: 400 }], accent: 1, position: 'bottom' } },
  { id: 'side_card', name: 'Side card', hint: 'A title and up to three points', group: 'Cards', template: 'side_card', ms: 3500,
    data: { title: '3 things to know', lines: [{ text: 'Start small', at_ms: 300 }, { text: 'Post every day', at_ms: 900 }, { text: 'Reply to everyone', at_ms: 1500 }], position: 'top' } },
  { id: 'counter', name: 'Counter', hint: 'A number counting up', group: 'Cards', template: 'counter', ms: 3000,
    data: { value: 100, prefix: '', suffix: '%', label: 'Growth this month', position: 'top' } },
  { id: 'sticker', name: 'Sticker', hint: 'A tilted label: a number, a warning', group: 'Labels', template: 'sticker', ms: 2500,
    data: { text: '2 MONTHS', position: 'top', side: 'left' } },
  { id: 'tag', name: 'Tag', hint: 'A small flat label: step 01, final', group: 'Labels', template: 'sticker', ms: 2500,
    data: { text: 'step 01', kind: 'tag', position: 'top', side: 'left' } },
  { id: 'name_tag', name: 'Name tag', hint: 'Who is talking, or the topic', group: 'Labels', template: 'lower_third', ms: 3500,
    data: { title: 'Your Name', sub: 'What you do', position: 'bottom' } },
  { id: 'point', name: 'Numbered point', hint: 'One point of a list said on camera', group: 'Labels', template: 'marker', ms: 2500,
    data: { n: 1, text: 'Start small' } },
  { id: 'big_word', name: 'Big word', hint: 'One to three huge words', group: 'Words', template: 'big_word', ms: 2500,
    data: { words: [{ text: 'FREE', at_ms: 0 }], position: 'top' } },
  { id: 'behind_word', name: 'Word behind you', hint: 'A huge word behind your head', group: 'Words', template: 'big_word', ms: 2500, behind: true,
    data: { words: [{ text: 'FOCUS', at_ms: 0 }], position: 'behind' } },
  { id: 'prompt', name: 'Prompt box', hint: 'A prompt typing itself', group: 'Words', template: 'prompt_box', ms: 3500,
    data: { text: 'Write me a hook for my reel', app: 'ChatGPT' } },
  { id: 'comment', name: 'Comment to get', hint: 'Comment "WORD" and get it', group: 'Calls to action', template: 'cta_bar', ms: 3000,
    data: { kind: 'comment', text: 'Comment "GROW"' } },
  { id: 'follow', name: 'Follow', hint: 'A follow button with your handle', group: 'Calls to action', template: 'cta_bar', ms: 3000,
    data: { kind: 'follow', text: 'Follow for more', handle: '@yourname' } },
  { id: 'rec', name: 'REC frame', hint: 'A camera frame: recording, behind the scenes', group: 'Frames', template: 'viewfinder', ms: 3000,
    data: { label: 'BEHIND THE SCENES', format: '4K · 30 FPS' } },
]

/** A look of the pro edit's (looks.json), as the renderer reads it */
export type GraphicLook = Record<string, unknown> & { name?: string; palette?: Record<string, string> }

/** A new graphic of `style` in `look`, `ms` long */
export function newGraphic(style: GraphicStyle, look: GraphicLook, lookId: string, ms = style.ms): GraphicLayer {
  const spec: GraphicScene = {
    id: `fx_${style.id}`, template: style.template, data: structuredClone(style.data),
    duration_ms: ms, width: 1080, height: 1920, transparent: true, placement: 'overlay', start_ms: 0, end_ms: ms,
    look: { ...structuredClone(look), id: lookId },
  }
  return { v: 1, spec, edited: true, ...(style.behind ? { behind: true } : {}) }
}

/** The look a project's graphics already use (a pro edit's: new ones then match it), or null */
export function lookInUse(overlays: Pick<Overlay, 'graphic'>[]): { id: string | null; look: GraphicLook } | null {
  const g = overlays.find(o => o.graphic?.spec?.look && typeof o.graphic.spec.look === 'object')
  if (!g) return null
  const look = g.graphic!.spec.look as GraphicLook
  return { id: typeof look.id === 'string' ? look.id : null, look }
}

/**
 * A graphic as long as its place on the timeline: dragged longer than it was drawn (or much shorter: its ending would be
 * cut off), its scene takes the new length and it is drawn again at export. `needMs` = where it plays to in its own time.
 */
export function timedGraphic(g: GraphicLayer, needMs: number): GraphicLayer {
  const was = Number(g.spec.duration_ms) || 0
  const need = Math.round(needMs)
  if (!(need > 0) || (need <= was + 40 && need >= was - 200)) return g
  return { ...g, spec: { ...g.spec, duration_ms: need, end_ms: Number(g.spec.start_ms ?? 0) + need }, edited: true }
}

/** Where an overlay's graphic plays to in its own time (its start in the drawn video plus its length on the timeline) */
export const graphicNeedMs = (o: Pick<Overlay, 'start_ms' | 'end_ms' | 'source_offset_ms'>) => (o.source_offset_ms ?? 0) + (o.end_ms - o.start_ms)
