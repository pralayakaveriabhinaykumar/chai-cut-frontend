/**
 * "Edit video" for a reel: the ways into a shot and the effects over it. The names, the limits and the places are the worker's own (its
 * src/lib/reelPanelFx.ts: keep the two the same); it checks every choice again and draws them. Here they are only shown roughly.
 */
export interface Fx { id: string; at?: number[]; frames?: number; [option: string]: unknown }

export const WAYS: [string, string][] = [['cut', 'Plain cut'], ['melt', 'Fade'], ['zoom', 'Zoom through'], ['whip left', 'Swipe left'], ['whip right', 'Swipe right'], ['whip up', 'Swipe up'], ['whip down', 'Swipe down'], ['slide left', 'Push left'], ['slide up', 'Push up'], ['flash', 'Flash'], ['light', 'Bright fade'], ['dip', 'Through black'], ['punch', 'Jump closer'], ['shake', 'Shake'], ['spin', 'Spin'], ['glitch', 'Glitch'], ['leak', 'Light leak']]
export const FIRST_WAYS = ['cut', 'punch', 'flash', 'shake']
/** Ways a reel can have that are not to be chosen here */
const OTHER: Record<string, string> = { match: 'Matching shapes', rush: 'Rush', 'whip up left': 'Swipe', 'whip up right': 'Swipe', 'whip down left': 'Swipe', 'whip down right': 'Swipe', 'slide right': 'Push right', 'slide down': 'Push down' }
export const wayName = (id: string) => WAYS.find(([w]) => w === id)?.[1] ?? OTHER[id] ?? 'As it is'

/** Looks by the worker's names. filter and tint: about how a picture looks with it, for the page only */
const LOOKS: Record<string, { name: string; filter?: string; tint?: string }> = {
  auto: { name: 'Our choice' }, ref: { name: 'Like your reel' }, natural: { name: 'Natural', filter: 'contrast(1.02) saturate(1.02)' }, clean_bright: { name: 'Bright', filter: 'brightness(1.07) contrast(1.05) saturate(1.1)' }, reel_warm: { name: 'Warm', filter: 'saturate(1.08)', tint: 'rgba(255,150,60,.2)' }, reel_gold: { name: 'Golden', filter: 'saturate(1.1)', tint: 'rgba(255,140,20,.42)' },
  cool_tech: { name: 'Cool', tint: 'rgba(60,130,255,.26)' }, teal_orange: { name: 'Cinema', filter: 'contrast(1.04)', tint: 'linear-gradient(rgba(255,150,80,.2),rgba(0,120,140,.3))' }, moody_dark: { name: 'Moody', filter: 'brightness(.88) contrast(1.16) saturate(.82)' }, vintage_fade: { name: 'Faded film', filter: 'contrast(.86) saturate(.76) brightness(1.04)', tint: 'rgba(255,190,150,.16)' }, bw_punch: { name: 'Black and white', filter: 'grayscale(1) contrast(1.2)' },
}
export const lookOf = (id: string | undefined): { name: string; filter?: string; tint?: string } => LOOKS[id ?? 'auto'] ?? { name: 'As it is' }

export const SPEEDS = [0.5, 0.7, 1, 1.5, 2, 3]

const KINDS: Record<string, { name: string; least: number; need?: number; from?: number }> = {
  strobe: { name: 'Flash on the beat', least: 10 }, zoom_pulse: { name: 'Zoom on the beat', least: 8 }, split: { name: 'Colours pulled apart', least: 8 }, freeze: { name: 'Freeze', least: 24, need: 10 }, photo: { name: 'Photo', least: 30, need: 25 },
  reverse: { name: 'Rewind', least: 24, need: 9, from: 10 }, stutter: { name: 'Repeat', least: 22, need: 15 }, black: { name: 'Blink of black', least: 10 }, letterbox: { name: 'Cinema bars', least: 6 }, grain: { name: 'Film grain', least: 6 },
}
export const EFFECTS = Object.keys(KINDS)
export const fxName = (id: string) => KINDS[id]?.name ?? ({ slow: 'Slow motion', fade: 'Fade' } as Record<string, string>)[id] ?? 'Effect'
const TIMED = ['freeze', 'photo', 'reverse', 'stutter'], FLASHES = ['flash', 'light', 'dip']
const arrives = (e: string) => e.startsWith('whip') ? 7 : e.startsWith('slide') ? 9 : ({ melt: 11, light: 11, match: 14, leak: 14, flash: 4, glitch: 7, dip: 7, zoom: 7, spin: 7 } as Record<string, number>)[e] ?? 0
function placeOf(id: string, frames: number, enter: string): number | null {
  const { need = 0, from = 3 } = KINDS[id], first = Math.max(from, arrives(enter) + 1), last = frames - need
  return last < first ? null : Math.max(first, Math.min(last, Math.round(frames * (id === 'reverse' ? 0.5 : 0.3))))
}
/** Only one of those that stop time: choosing another puts it in the place of the first */
export const withFx = (has: string[], id: string): string[] => has.includes(id) ? has.filter(x => x !== id) : [...has.filter(x => !(TIMED.includes(id) && TIMED.includes(x))), id]
/** Why a shot cannot have this effect. Null: it can */
export function fxWhy(id: string, c: { frames: number; enter: string; heard: boolean }): string | null {
  const k = KINDS[id]
  if (!k) return null
  if (c.heard && TIMED.includes(id)) return `“${k.name}” stops the picture, and the sound of this shot is heard.`
  return c.frames < k.least || k.need && placeOf(id, c.frames, c.enter) === null ? `The shot is too short for “${k.name}”.` : null
}
/** Where a new one goes: on the beats inside the shot (pictures from its start) */
export function fxFor(ids: string[], now: Fx[] | undefined, c: { frames: number; enter: string; beats: number[] }): Fx[] {
  return ids.map(id => {
    const old = now?.find(f => f.id === id)
    if (old) return old
    const on = c.beats.filter(f => f >= (id === 'strobe' && FLASHES.includes(c.enter) ? 10 : 0) && f <= c.frames - 6)
    if (id === 'grain') return { id }
    if (id === 'letterbox') return { id, held: true }
    if (id === 'black') return { id, at: [c.frames - 3] }
    if (TIMED.includes(id)) return { id, at: [placeOf(id, c.frames, c.enter) ?? 3] }
    return { id, at: on.length ? on.slice(0, id === 'strobe' ? 1 : 6) : [FLASHES.includes(c.enter) ? c.frames >> 1 : 0] }
  })
}
/** The shot where a fourth flash would come in one second. Null: none */
export function tooManyFlashes(cuts: { from: number; enter: string }[]): number | null {
  const at = cuts.flatMap((c, k) => FLASHES.includes(c.enter) ? [{ k, f: c.from }] : []), i = at.findIndex((x, j) => j >= 3 && x.f - at[j - 3].f < 30)
  return i < 0 ? null : at[i].k
}

/** How a picture of a cut roughly looks with them: closer (near), moved by shares of the picture, turned, brighter, darker; k: the picture whose moment is shown */
export interface Seen { near: number; x: number; y: number; turn: number; white: number; black: number; bars: number; photo: boolean; k: number }
export function seenAt(enter: string, fx: Fx[] | undefined, k: number): Seen {
  const s: Seen = { near: 1, x: 0, y: 0, turn: 0, white: 0, black: 0, bars: 0, photo: false, k }, p = Math.max(0, 1 - (k + 0.5) / 7) ** 2.2, out = Math.max(0, 1 - (k + 1) / 10), swing = Math.exp(-k / 4)
  if (enter.startsWith('whip')) { s.x = (enter.includes('left') ? 1 : enter.includes('right') ? -1 : 0) * p * 0.9; s.y = (enter.includes('up') ? 1 : enter.includes('down') ? -1 : 0) * p * 0.9 }
  else if (enter.startsWith('slide')) { s.x = enter.endsWith('left') ? out : enter.endsWith('right') ? -out : 0; s.y = enter.endsWith('up') ? out : enter.endsWith('down') ? -out : 0 }
  else if (enter === 'zoom' || enter === 'rush') s.near += 0.7 * p
  else if (enter === 'spin') { s.near += 0.5 * p; s.turn = -31 * p }
  else if (enter === 'flash') { s.white = [0.85, 0.5, 0.24, 0.09][k] ?? 0; s.near += 0.16 * swing }
  else if (enter === 'light' || enter === 'leak') s.white = k < 11 ? 0.35 * Math.sin(Math.PI * (k + 1) / 12) : 0
  else if (enter === 'dip') s.black = Math.max(0, 1 - (k + 1) / 7)
  else if (enter === 'punch') s.near += 0.14 * swing
  else if (enter === 'shake') { s.near += 0.066 * swing; s.x = 0.028 * swing * Math.sin(k * 2.4); s.y = 0.022 * swing * Math.cos(k * 3.1) }
  else if (enter === 'glitch') s.x = k < 6 ? (k % 2 ? 0.05 : -0.05) * (1 - k / 6) : 0
  for (const f of fx ?? []) {
    const a = f.at?.filter(x => x <= k).pop(), on = a === undefined ? -1 : k - a, n = f.frames ?? 0
    if (f.id === 'letterbox') s.bars = Number(f.size ?? 0.12)
    if (on < 0) continue
    if (f.id === 'strobe') s.white = Math.max(s.white, [0.8, 0.5, 0.25, 0.1][on] ?? 0)
    else if (f.id === 'zoom_pulse') s.near += Number(f.amount ?? 0.14) * Math.exp(-on / 4)
    else if (f.id === 'black') s.black = on < (n || 3) ? 1 : 0
    else if (f.id === 'freeze' || f.id === 'photo') { const long = n || (f.id === 'photo' ? 20 : 10); if (on < long) { s.k = a!; if (f.id === 'photo') { s.photo = true; s.white = [0.8, 0.5, 0.25][on] ?? 0 } } else s.k = k - long }
    else if (f.id === 'reverse') { const long = n || 9, back = Number(f.speed ?? 2); s.k = on < long ? Math.max(0, a! - on * back) : Math.max(0, a! - long * back) + (on - long) }
    else if (f.id === 'stutter') { const piece = Number(f.piece ?? 5), times = Number(f.times ?? 3); if (on < piece * times) { s.k = a! + on % piece; s.near += 0.06 * Math.floor(on / piece) } else s.k = a! + on - piece * (times - 1) }
  }
  return s
}
