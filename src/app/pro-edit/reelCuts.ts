/**
 * "Edit video" for a reel (REEL_PANEL=on): what the panel does to the reel's list of cuts. No screen here and no server, so it is tested on
 * its own (reelCuts.test.ts). The worker checks every list again and has the last word (its src/lib/reelPanel.ts: `trimmed` and `dressed`
 * are the same there: keep them so).
 */
import { onBeats } from './reelSongs'
import { byWord, changedHere, hangs, isWhole, isYou, kindOf, rulesOf, standsIn, titlesOf, underVoice, viewsAt, wordEdges, wrongHere, youMoment, type View } from './reelKinds'
import { FIRST_WAYS, fxFor, fxName, fxWhy, tooManyFlashes, type Fx } from './reelFx'

export interface Part { start_ms: number; end_ms: number; frames: number }
export interface Span { start_ms: number; end_ms: number }
export type Box = [number, number, number, number]
export interface PanelCutIn { n: number; window: string; clip: string; shot: number; what: string; frames: number; parts: Part[]; x: [number, number]; box: Box; fit?: [number, number]; hide?: { from_ms: number; to_ms: number; box: number[] }[]; room: Span; zoom?: [number, number]; /** Why it cannot show more of its clip */ lock?: string; /** It lands on the song's big moment */ drop?: true; /** Its own sound is what is heard */ leads?: true; /** Something of its own sound is heard */ heard?: true; /** The way into it. None: a reel made before that could be changed here */ enter?: string; fx?: Fx[]; /** Colours it was given by hand */ look?: string
  /** (vlog) The speaker, saying it. (dance) sync: a camera */ you?: true; sync?: boolean
  /** (steps) Where on the screen its picture lies, and the way of the picture over the page */ area?: Box; path?: { f: number; x: number; y: number; w: number }[]; /** The step's result is seen in it, and until when it has to be */ ends_step?: true; needs_ms?: number; /** Every word its room has, by the clock of its clip */ words?: Word[] }
export interface Word { word: string; start_ms: number; end_ms: number }
export interface Moment { window: string; clip: string; shot: number; what: string; start_ms: number; end_ms: number; room: Span; x: [number, number]; box: Box; /** Why it cannot be brought in here */ lock?: string; /** (dance) A camera; its clip time = where the recording is + offset_ms */ camera?: true; offset_ms?: number; /** (steps) A step that is out: as long as it was, and a picture of it */ frames?: number; at_ms?: number }
export type Spot = 'high' | 'mid' | 'low'
export interface Scene { id: string; template: string; duration_ms: number; width: number; height: number; look: { palette: Record<string, string>; head_font?: string; [more: string]: unknown }; data: Record<string, unknown>; [more: string]: unknown }
export interface PanelTitleIn { n: number; kind: 'opening' | 'place' | 'goal' | 'step'; from: number; frames: number; on: boolean; text: string; kicker: string; font: string | null; color: string | null; spot: Spot; scene?: Scene; /** (steps) Its step goes by too quickly for it */ unseen?: boolean }
/** panel.json, as the worker saved it */
export interface ReelPanel {
  v: 1; /** None: cut to music. The others: reelKinds.ts */ kind?: 'voice' | 'vlog' | 'dance' | 'steps'; /** Its colours, and those it can have. None: a reel made before they could be changed here */ look?: string; looks?: string[]; fps: number; from_ms: number; reel_frames: number; fonts: string[]
  song: { name: string; on: boolean; db: number; seconds: number; key: string | null; beats: number[]; beside: boolean; /** (dance) The recording it is cut on: this clip */ clip?: string } | null
  /** Others it can be cut to. own: the creator's, sent before */ songs?: { name: string; moods: string[]; seconds: number; bpm: number; key: string; beats: number[]; downbeats: number[]; drop_ms: number | null; own?: true }[]
  clips: Record<string, { title: string; duration_ms: number; width: number; height: number; /** Pictures a second. None: a reel made before its speed could be changed here */ fps?: number }>
  cuts: PanelCutIn[]; moments: Moment[]; titles: PanelTitleIn[]; end: { text: string; on: boolean; frames: number; scene: Scene } | null
  /** (voice, vlog) The list is always this long; the words on the screen; the speaker, by stretches of the voice */ fixed_frames?: number; captions?: { from: number; scene: Scene }[]; you?: { window: string; clip: string; shot: number; at_ms: number; start_ms: number; end_ms: number; x: [number, number]; box: Box }[]
  /** What is heard: stretches of clips, by the clock of the reel. words, marks: (voice, vlog) */ voice?: { parts: { clip: string; start_ms: number; end_ms: number; at_ms: number }[]; words?: Word[]; marks?: number[] } | null
  /** (steps) Someone explains */ spoken?: boolean; least_steps?: number
}

export interface DraftCut { n: number; window: string; skip: number; frames: number; slide_ms: number; /** Only when another was chosen */ enter?: string; /** All the effects it is to have, only when that was changed */ fx?: string[]; /** One speed all through, only when it was chosen */ speed?: number; /** Colours of its own; 'reel': the reel's again */ look?: string }
export interface DraftTitle { n: number | null; on: boolean; text: string; kicker: string; font: string | null; color: string | null; spot: Spot }
/** The reel as the creator has it now. It is also what is sent */
export interface Draft { cuts: DraftCut[]; from_ms: number; titles: DraftTitle[]; end: { on: boolean; text: string } | null; song: { on: boolean; db: number; /** Another song: one of `songs`, or a file sent with the change (its beat is found when it is saved, and the cuts laid on it) */ use?: { name: string; own?: false } | { own: true; key: string; name: string } }; /** Other colours for the whole reel */ look?: string }
/** beat: edges go from beat to beat. fill: the shot beside takes the time, and the reel stays as long as it is */
export interface Way { beat: boolean; fill: boolean }
/** A change done, or why not. note: something to know about how it was done */
export type Done = { draft: Draft; note?: string } | { why: string }

/** (a dance is never slowed down) */
export const slowestOf = (p: ReelPanel) => kindOf(p) === 'dance' ? 0.98 : SLOWEST
export const LEAST = 12, MOST_FRAMES = 60 * 30, LEAST_FRAMES = 3 * 30, SLOWEST = 0.45
/** The longest one shot can be: a speaker, or a step, is seen for as long as it takes */
export const longestOf = (p: ReelPanel) => underVoice(p) || kindOf(p) === 'steps' ? 36_000 : MOST_FRAMES
export const fewest = (p: ReelPanel) => kindOf(p) === 'music' ? Math.min(3, p.cuts.length) : 1
export const secs = (frames: number) => `${(frames / 30).toFixed(1)} s`

export function firstDraft(p: ReelPanel): Draft {
  return { cuts: p.cuts.map(c => ({ n: c.n, window: c.window, skip: 0, frames: c.frames, slide_ms: 0 })), from_ms: p.from_ms, titles: p.titles.map(({ n, on, text, kicker, font, color, spot }) => ({ n, on, text, kicker, font, color, spot })), end: p.end && { on: p.end.on, text: p.end.text }, song: { on: p.song?.on ?? false, db: p.song?.db ?? 0 } }
}
export const sameDraft = (a: Draft, b: Draft) => JSON.stringify(a) === JSON.stringify(b)

// ── The film of a cut ────────────────────────────────────────────────────────

/** The film of a cut through another window of time (the worker's own `trimmed`) */
export function trimmed(parts: Part[], skip: number, frames: number): Part[] {
  const out: Part[] = []
  let at = 0
  parts.forEach((p, i) => {
    const lo = i ? Math.max(at, skip) : skip, hi = i === parts.length - 1 ? skip + frames : Math.min(at + p.frames, skip + frames), rate = (p.end_ms - p.start_ms) / p.frames
    if (hi > lo) out.push({ start_ms: Math.round(p.start_ms + (lo - at) * rate), end_ms: Math.round(p.start_ms + (hi - at) * rate), frames: hi - lo })
    at += p.frames
  })
  return out
}
export const spanOf = (parts: Part[]): Span => ({ start_ms: parts[0].start_ms, end_ms: parts[parts.length - 1].end_ms })
const momentOf = (p: ReelPanel, c: DraftCut) => c.window === p.cuts[c.n].window ? null : isYou(p, c) ? youMoment(p) : p.moments.find(m => m.window === c.window) ?? null
/** What a cut is of: the shot it was, or the moment put in its place */
type Source = Pick<PanelCutIn, 'clip' | 'shot' | 'what' | 'x' | 'box' | 'fit' | 'hide' | 'room' | 'drop' | 'leads' | 'area' | 'path'> & { zoom: [number, number]; /** Its film before anything is cut off */ base: Part[] }
export function sourceOf(p: ReelPanel, c: DraftCut): Source {
  const own = p.cuts[c.n], m = momentOf(p, c), run = (base: Part[]): Part[] => c.speed ? [{ start_ms: base[0].start_ms, end_ms: base[0].start_ms + 1000 * c.speed, frames: 30 }] : base
  return m ? { clip: m.clip, shot: m.shot, what: m.what, x: m.x, box: m.box, room: m.room, zoom: [1, 1] as [number, number], base: isWhole(p, c) ? [{ start_ms: m.start_ms, end_ms: m.end_ms, frames: c.frames }] : run([{ start_ms: m.start_ms, end_ms: m.start_ms + 1000, frames: 30 }]), ...(own.leads ? { leads: true as const } : {}) } : { ...own, zoom: own.zoom ?? [1, 1] as [number, number], base: run(own.parts) }
}
/** Where its film may come from: its shot, up to where another cut of the same shot begins */
export function roomOf(p: ReelPanel, d: Draft, i: number): Span {
  const s = sourceOf(p, d.cuts[i]), room = { ...s.room }, now = spanOf(rawParts(p, d.cuts[i])), middle = (now.start_ms + now.end_ms) / 2
  d.cuts.forEach((o, j) => {
    if (j === i || hangs(p, o) || sourceOf(p, o).clip !== s.clip) return
    const b = spanOf(partsOf(p, o))
    if ((b.start_ms + b.end_ms) / 2 < middle) room.start_ms = Math.max(room.start_ms, b.end_ms); else room.end_ms = Math.min(room.end_ms, b.start_ms)
  })
  return room.end_ms > room.start_ms ? room : now
}
function rawParts(p: ReelPanel, c: DraftCut): Part[] {
  // (a look put into a dance: round its best moment, as the worker lays it)
  const m = kindOf(p) === 'dance' && !hangs(p, c) ? momentOf(p, c) : null
  if (m) { const long = c.frames * 1000 / 30, a = Math.round((m.start_ms + m.end_ms - long) / 2 + c.slide_ms); return [{ start_ms: a, end_ms: Math.round(a + long), frames: c.frames }] }
  const parts = trimmed(sourceOf(p, c).base, c.skip, c.frames)
  return c.slide_ms ? parts.map(x => ({ ...x, start_ms: x.start_ms + c.slide_ms, end_ms: x.end_ms + c.slide_ms })) : parts
}
/** What is shown of its clip: moved into its room, and a little slower where its film is a hair too short (as the worker does it) */
export function partsOf(p: ReelPanel, c: DraftCut, room: Span = sourceOf(p, c).room): Part[] {
  if (!c.skip && !c.slide_ms && !c.speed && !momentOf(p, c) && c.frames === p.cuts[c.n].frames) return p.cuts[c.n].parts
  const parts = rawParts(p, c), s = spanOf(parts), have = room.end_ms - room.start_ms, need = s.end_ms - s.start_ms
  if (need > have) { let to = room.start_ms; return parts.map(x => { const a = to; to += (x.end_ms - x.start_ms) * have / need; return { ...x, start_ms: Math.round(a), end_ms: Math.round(to) } }) }
  const by = Math.max(0, room.start_ms - s.start_ms) - Math.max(0, s.end_ms - room.end_ms)
  return by ? parts.map(x => ({ ...x, start_ms: Math.round(x.start_ms + by), end_ms: Math.round(x.end_ms + by) })) : parts
}
/** The same cut with its place in its clip written down, so that it stays inside its room whatever is done next */
function settled(p: ReelPanel, d: Draft, i: number): DraftCut {
  if (hangs(p, d.cuts[i])) return { ...d.cuts[i], skip: 0, slide_ms: 0 }
  const c = d.cuts[i], raw = spanOf(rawParts(p, c)), room = roomOf(p, d, i), by = Math.max(0, room.start_ms - raw.start_ms) - Math.max(0, raw.end_ms - room.end_ms)
  return by && raw.end_ms - raw.start_ms <= room.end_ms - room.start_ms ? { ...c, slide_ms: Math.round(c.slide_ms + by) } : c
}
/** The most pictures its film gives at the speed it has */
export function mostOf(p: ReelPanel, d: Draft, i: number, skip = d.cuts[i].skip): number {
  if (hangs(p, d.cuts[i])) return longestOf(p)
  const c = d.cuts[i], room = roomOf(p, d, i), have = room.end_ms - room.start_ms + 1, base = sourceOf(p, c).base
  const need = (frames: number) => { const s = spanOf(trimmed(base, skip, frames)); return s.end_ms - s.start_ms }
  let lo = 1, hi = longestOf(p)
  while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (need(mid) <= have) lo = mid; else hi = mid - 1 }
  return need(lo) <= have ? lo : 0
}

// ── Where things lie in the reel ─────────────────────────────────────────────

export const totalOf = (d: Draft) => d.cuts.reduce((a, c) => a + c.frames, 0)
export const startOf = (d: Draft, i: number) => d.cuts.slice(0, i).reduce((a, c) => a + c.frames, 0)
/** The cut at a picture of the reel */
export function cutAt(d: Draft, frame: number): number { let at = 0; for (let i = 0; i < d.cuts.length; i++) { at += d.cuts[i].frames; if (frame < at) return i } return d.cuts.length - 1 }
/** Where a change of picture is best, in pictures of the reel: the song's beats, or where a phrase of the voice ends */
const pointsAt = (p: ReelPanel, d: Draft, i: number, edge: 'start' | 'end', way: Way) => byWord(p) ? wordEdges(p, d, i, edge) : way.beat ? beatsIn(p, d) : []
/** The song as it is now. One that was just sent has no beats yet */
export const songOf = (p: ReelPanel, d: Draft): { name: string; seconds: number; beats: number[]; drop_ms?: number | null; sent?: true } | null => { const u = d.song.use; return !u ? p.song : u.own ? { name: u.name, seconds: 900, beats: [], sent: true } : p.songs?.find(s => s.name === u.name) ?? p.song }
export const beatsIn = (p: ReelPanel, d: Draft): number[] => underVoice(p) ? p.voice?.marks ?? [] : !p.song || !d.song.on ? [] : songOf(p, d)!.beats.map(b => Math.round((b - d.from_ms) * 30 / 1000)).filter(f => f > 0 && f < totalOf(d) + 60)
/** Titles where they are now: a place's name goes with its shot; the opening line stays at the start */
export type TitleNow = DraftTitle & { kind: PanelTitleIn['kind']; from: number; frames: number; scene?: Scene; unseen?: true; /** Its shot is out, and it with it */ gone?: true }
export function titlesIn(p: ReelPanel, d: Draft): TitleNow[] {
  if (underVoice(p) || kindOf(p) === 'steps') return titlesOf(p, d)
  const total = totalOf(d), first = firstDraft(p), one = p.titles[0]?.scene ?? p.end?.scene
  return d.titles.flatMap((t): TitleNow[] => {
    if (t.n === null) return one ? [{ ...t, kind: 'opening' as const, from: 0, frames: Math.min(75, total), scene: { ...one, id: 'new', template: 'reel_title', data: { kind: 'opening', style: one.data.style, text: '', kicker: '' } } }] : []
    const m = p.titles[t.n]
    if (m.kind === 'opening') { const from = Math.min(m.from, Math.max(0, total - 20)); return [{ ...t, kind: m.kind, from, frames: Math.min(m.frames, total - from), scene: m.scene }] }
    const k = cutAt(first, m.from), j = d.cuts.findIndex(c => c.n === k), off = m.from - startOf(first, k), c = d.cuts[j]
    if (!c || momentOf(p, c)) return [{ ...t, kind: m.kind, from: -1, frames: 0, scene: m.scene, gone: true as const }]
    const from = startOf(d, j) + Math.min(off, Math.max(0, c.frames - 20)), over = m.from + m.frames <= startOf(first, k) + p.cuts[k].frames + 2
    return [{ ...t, kind: m.kind, from, frames: Math.max(12, Math.min(m.frames, over ? startOf(d, j) + c.frames - from : total - from)), scene: m.scene }]
  })
}
/** A title's scene with what was chosen for it (the worker's own `dressed`) */
export function dressed(scene: Scene, t: { text: string; kicker: string; font: string | null; color: string | null; spot: Spot }, frames: number): Scene {
  const { high: _h, mid: _m, ...data } = scene.data, p = scene.look.palette, same = data.text === t.text && (data.kicker ?? '') === t.kicker, last = t.text.split(' ').length - 1, { accent: _a, ...rest } = data
  if (scene.template === 'step_title') return { ...scene, duration_ms: Math.round(frames * 1000 / 30), data: { ...scene.data, text: t.text } }
  return { ...scene, duration_ms: Math.round(frames * 1000 / 30), look: { ...scene.look, ...(t.font ? { head_font: t.font } : {}), ...(t.color ? { palette: { ...p, text: t.color, accent: t.color } } : {}) },
    data: { ...(same ? data : { ...rest, text: t.text, kicker: t.kicker, own: true, ...(data.kind === 'opening' && last > 0 ? { accent: last } : {}) }), ...(t.spot === 'low' ? {} : { [t.spot]: true }) } }
}
/** The way into a cut as it stands now, and its effects. (The first one has nothing before it to come out of) */
export const wayOf = (p: ReelPanel, d: Draft, i: number): string => { const c = d.cuts[i], e = c.enter ?? p.cuts[c.n].enter ?? 'cut'; return i || !c.n && !c.enter || FIRST_WAYS.includes(e) ? e : 'cut' }
export const fxOf = (p: ReelPanel, c: DraftCut): string[] => c.fx ?? p.cuts[c.n].fx?.map(f => f.id) ?? []
export const heardIn = (p: ReelPanel, c: DraftCut): boolean => momentOf(p, c) ? !!p.cuts[c.n].leads : !!p.cuts[c.n].heard
export function setWay(p: ReelPanel, d: Draft, i: number, enter: string): Done {
  const { enter: _, ...c } = d.cuts[i], next: Draft = { ...d, cuts: d.cuts.map((x, j) => j === i ? enter === p.cuts[c.n].enter ? c : { ...c, enter } : x) }, k = flashes(p, next)
  return k === null || flashes(p, d) !== null ? { draft: next } : { why: 'More than three flashes in a second hurt the eyes. Choose another way.' }
}
/** The colours a cut was given for itself. Undefined: it has the reel's */
export const ownLook = (p: ReelPanel, c: DraftCut): string | undefined => c.look ? c.look === 'reel' ? undefined : c.look : c.window === p.cuts[c.n].window ? p.cuts[c.n].look : undefined
export function setLook(p: ReelPanel, d: Draft, i: number, look: string): Draft {
  const { look: _, ...c } = d.cuts[i], own = ownLook(p, c) ?? 'reel'
  return { ...d, cuts: d.cuts.map((x, j) => j === i ? look === own ? c : { ...c, look } : x) }
}
export function setReelLook(p: ReelPanel, d: Draft, look: string): Draft { const { look: _, ...rest } = d; return look === p.look ? rest : { ...rest, look } }
/** How fast its film runs all through. Null: it changes inside the shot */
export function speedOf(p: ReelPanel, c: DraftCut): number | null {
  const rates = sourceOf(p, c).base.map(x => (x.end_ms - x.start_ms) * 0.03 / x.frames), own = p.cuts[c.n]
  return rates.every(r => Math.abs(r - rates[0]) < 0.06) && (c.fx ?? own.fx?.map(f => f.id) ?? []).every(x => x !== 'slow') ? Math.round(rates[0] * 20) / 20 : null
}
/** Why it cannot run at this speed. Null: it can */
export const speedWhy = (p: ReelPanel, c: DraftCut, speed: number): string | null => speed !== 1 && heardIn(p, c) ? 'Its own sound is heard, so it keeps its own speed.' : speed < 0.6 && (p.clips[sourceOf(p, c).clip]?.fps ?? 30) < 28 ? 'It was filmed with too few pictures a second for half its speed.' : null
/** Another speed, round the same moment of the film. Null: as it was made */
export function setSpeed(p: ReelPanel, d: Draft, i: number, speed: number | null): Done {
  const { speed: _, ...c } = d.cuts[i], why = speed ? speedWhy(p, d.cuts[i], speed) : null, slow = fxOf(p, d.cuts[i]).includes('slow'), mid = (c: DraftCut) => { const s = spanOf(rawParts(p, c)); return (s.start_ms + s.end_ms) / 2 }
  if (why) return { why }
  const now = spanOf(partsOf(p, d.cuts[i])), next: DraftCut = { ...c, skip: 0, slide_ms: 0, ...(speed ? { speed } : {}), ...(speed && slow ? { fx: fxOf(p, d.cuts[i]).filter(x => x !== 'slow') } : {}) }, by = Math.round((now.start_ms + now.end_ms) / 2 - mid(next))
  if (!speed && c.fx && !c.fx.includes('slow') && p.cuts[c.n].fx?.some(f => f.id === 'slow')) { const back = [...c.fx, 'slow']; if (back.length === p.cuts[c.n].fx!.length) delete next.fx; else next.fx = back }
  next.slide_ms = Math.abs(by) < 40 && !speed ? 0 : by
  const out = settle(p, put(d, i, next), i), most = mostOf(p, out, i)
  // (put() lays over what is there: what is to go has to be taken out)
  out.cuts[i] = Object.fromEntries(Object.entries({ ...out.cuts[i], speed: next.speed, fx: next.fx }).filter(([, v]) => v !== undefined)) as unknown as DraftCut
  return speed && most < c.frames ? { why: `Its clip has film for ${secs(most)} at that speed. Make the shot shorter, or choose a slower speed.` } : { draft: out }
}
export function setFx(p: ReelPanel, d: Draft, i: number, fx: string[]): Done {
  const { fx: _, ...c } = d.cuts[i], own = p.cuts[c.n].fx?.map(f => f.id) ?? [], same = fx.length === own.length && fx.every(x => own.includes(x)), why = fx.filter(x => !own.includes(x)).map(x => fxWhy(x, { frames: c.frames, enter: wayOf(p, d, i), heard: heardIn(p, c) })).find(Boolean)
  return why ? { why } : { draft: { ...d, cuts: d.cuts.map((x, j) => j === i ? same ? c : { ...c, fx } : x) } }
}
function flashes(p: ReelPanel, d: Draft): number | null { return tooManyFlashes(d.cuts.map((_, i) => ({ from: startOf(d, i), enter: wayOf(p, d, i) }))) }
/** One stretch of film seen twice, where a change made it so (the worker refuses it) */
function twiceIn(p: ReelPanel, d: Draft): string | null {
  if (kindOf(p) === 'steps') return null
  const all = laid(p, d).filter(c => !hangs(p, c)), is = (c: Laid) => { const x = d.cuts[c.i]; return c.swapped || !!x.skip || !!x.slide_ms || !!x.speed || x.frames !== p.cuts[x.n].frames }
  for (const [i, b] of all.entries()) for (const a of all.slice(0, i)) if (a.clip === b.clip && (is(a) || is(b))) {
    const [x, y] = [spanOf(a.parts), spanOf(b.parts)]
    if (Math.min(x.end_ms, y.end_ms) - Math.max(x.start_ms, y.start_ms) > 100) return `Shots ${a.i + 1} and ${b.i + 1} would show the same moment. Take another one for one of them.`
  }
  return null
}
/** What stops this reel from being made, in words. Null: nothing */
export function wrongIn(p: ReelPanel, d: Draft): string | null {
  if (kindOf(p) !== 'music') return wrongHere(p, d, twiceIn(p, d))
  const total = totalOf(d), few = fewest(p), twice = twiceIn(p, d)
  if (twice) return twice
  if (d.cuts.length < few) return `A reel needs at least ${few} shots.`
  if (total < LEAST_FRAMES || total > MOST_FRAMES) return `This reel would be ${secs(total)}. It can be 3 to 60 seconds.`
  if (d.song.on && p.song && d.from_ms + total * 1000 / 30 > songOf(p, d)!.seconds * 1000 + 50) return 'The song ends before the reel does. Make the reel shorter.'
  for (const [i, c] of d.cuts.entries()) if (c.fx) { const own = p.cuts[c.n].fx?.map(f => f.id) ?? [], why = c.fx.filter(x => !own.includes(x)).map(x => fxWhy(x, { frames: c.frames, enter: wayOf(p, d, i), heard: heardIn(p, c) })).find(Boolean); if (why) return `Shot ${i + 1}: ${why}` }
  if (d.cuts.some(c => c.enter)) { const k = flashes(p, d); if (k !== null) return `Shot ${k + 1}: more than three flashes in a second hurt the eyes. Choose another way into one of these shots.` }
  return null
}

// ── The changes ──────────────────────────────────────────────────────────────

const put = (d: Draft, i: number, c: Partial<DraftCut>): Draft => ({ ...d, cuts: d.cuts.map((x, j) => j === i ? { ...x, ...c } : x) })
const settle = (p: ReelPanel, d: Draft, ...of: number[]) => of.reduce((x, i) => ({ ...x, cuts: x.cuts.map((c, j) => j === i ? settled(p, x, i) : c) }), d)
/** The reel got longer or shorter before the song's big moment: the song begins that much earlier or later, so the same shot still lands on it */
function onHit(p: ReelPanel, was: Draft, now: Draft): Draft {
  if (!p.song || !now.song.on) return now
  const hit = laid(p, was).find(c => c.i && c.drop)?.n ?? -1, at = (d: Draft) => { const i = d.cuts.findIndex(c => c.n === hit); return i < 0 ? -1 : startOf(d, i) }, a = at(was), b = at(now)
  if (hit < 0 || a < 0 || b < 0 || a === b) return now
  const from_ms = Math.round(now.from_ms + (a - b) * 1000 / 30)
  return from_ms < 0 ? now : { ...now, from_ms }
}
const near = (beats: number[], frame: number) => beats.reduce((best, b) => Math.abs(b - frame) < Math.abs(best - frame) ? b : best, beats[0] ?? frame)
const NO_FILM = 'has no more film there'

/** One edge of a cut to another picture of the reel. (`to` is counted in the reel as it is) */
export function trim(p: ReelPanel, d: Draft, i: number, edge: 'start' | 'end', to: number, way: Way): Done {
  const a = startOf(d, i), now = edge === 'start' ? a : a + d.cuts[i].frames, beats = pointsAt(p, d, i, edge, way), goal = beats.length ? near(beats, to) : Math.round(to)
  // by: how many pictures the edge goes to the right
  let by = goal - now
  if (!by) return { draft: d }
  const c = d.cuts[i], { one, fill, point } = rulesOf(p), next_ = byWord(p) ? 'word' : point?.to ?? 'beat', name = `${one} ${i + 1}`, longer = edge === 'end' ? by > 0 : by < 0
  const j = edge === 'end' ? i + 1 : i - 1, other = d.cuts[j]
  if (isWhole(p, c)) return { why: 'A step that comes back comes back whole. Save it first, then shorten it.' }
  if (way.fill && !other) return { why: fill === 'always' ? edge === 'end' ? 'It ends with your voice, so its end cannot be moved.' : 'It begins with your voice, so its start cannot be moved.' : edge === 'end' ? 'The last shot ends the reel. To move its end, choose “The reel gets shorter or longer”.' : 'The first shot opens the reel. To cut its start, choose “The reel gets shorter or longer”.' }
  const grown = Math.min(mostOf(p, d, i, edge === 'start' ? c.skip + by : c.skip), longestOf(p))
  const size = Math.abs(by), can = longer ? Math.max(0, grown - c.frames) : c.frames - LEAST
  let step = Math.min(size, can)
  if (step <= 0) return { why: longer ? p.cuts[c.n].lock && !momentOf(p, c) ? p.cuts[c.n].lock! : `${name} ${NO_FILM}.` : `${name} cannot be shorter than ${secs(LEAST)}.` }
  if (way.fill) {
    const room = longer ? other.frames - LEAST : Math.max(0, mostOf(p, d, j, edge === 'end' ? other.skip - step : other.skip) - other.frames)
    step = Math.min(step, room)
    if (step <= 0) return { why: longer ? `Shot ${j + 1} cannot be shorter than ${secs(LEAST)}.` : p.cuts[other.n].lock && !momentOf(p, other) ? `Shot ${j + 1} cannot take the time: ${p.cuts[other.n].lock!.charAt(0).toLowerCase()}${p.cuts[other.n].lock!.slice(1)}` : `Shot ${j + 1} ${NO_FILM}, so it cannot take the time. ${fill === 'always' ? 'Swap it for a longer one' : 'Choose “The reel gets shorter or longer”, or swap it'}.` }
  }
  // (stopped before the beat it was to go to: the last beat before that, or no change at all is said)
  if (beats.length && step < size) {
    const reach = beats.filter(b => by > 0 ? b > now && b <= now + step : b < now && b >= now - step), best = by > 0 ? Math.max(...reach) : Math.min(...reach)
    if (!reach.length) return { why: byWord(p) ? 'There is no whole word more to go to there.' : longer && way.fill && step < Math.min(size, can) ? `Shot ${j + 1} is too short to give ${next_ === 'beat' ? 'a whole beat' : 'that much'}. Take it out, or turn off “${point!.stay}” to take less of it.` : `${longer || !way.fill || step === can ? name : `Shot ${j + 1}`} cannot go as far as the next ${next_}. Turn off “${point!.stay}” to move it by less.` }
    step = Math.abs(best - now)
  }
  by = Math.sign(by) * step
  let next = edge === 'end' ? put(d, i, { frames: c.frames + by }) : put(d, i, { skip: c.skip + by, frames: c.frames - by })
  if (way.fill) next = edge === 'end' ? put(next, j, { skip: other.skip + by, frames: other.frames - by }) : put(next, j, { frames: other.frames + by })
  next = settle(p, next, ...(way.fill ? [i, j] : [i]))
  return { draft: way.fill ? next : onHit(p, d, next) }
}
/** One step longer or shorter: a beat, or a tenth of a second */
export function nudge(p: ReelPanel, d: Draft, i: number, edge: 'start' | 'end', dir: 1 | -1, way: Way): Done {
  const at = startOf(d, i) + (edge === 'end' ? d.cuts[i].frames : 0), beats = pointsAt(p, d, i, edge, way)
  const to = beats.length ? dir > 0 ? beats.find(b => b > at + 1) : [...beats].reverse().find(b => b < at - 1) : at + 3 * dir
  // (the two ends of a voice: said as what they are, not as a missing phrase)
  if (to === undefined && rulesOf(p).fill === 'always' && !d.cuts[edge === 'end' ? i + 1 : i - 1]) return trim(p, d, i, edge, at + dir, { ...way, beat: false })
  return to === undefined ? { why: byWord(p) ? 'There is no word further on in this part.' : `There is no ${rulesOf(p).point?.to ?? 'beat'} further on.` } : trim(p, d, i, edge, to, way)
}
/** A cut out. Its time goes to the shots beside it, where they have the film; else the reel gets shorter, and that is said */
export function takeOut(p: ReelPanel, d: Draft, i: number, way: Way): Done {
  if (d.cuts.length <= fewest(p)) return { why: `A reel needs at least ${fewest(p)} shots.` }
  const time = d.cuts[i].frames, bare: Draft = { ...d, cuts: d.cuts.filter((_, j) => j !== i) }
  if (way.fill) {
    const give = (x: Draft, j: number, by: number, before: boolean): [Draft, number] => {
      const c = x.cuts[j]
      if (!c || by <= 0) return [x, 0]
      const n = Math.max(0, Math.min(by, (before ? mostOf(p, x, j, c.skip) : mostOf(p, x, j, c.skip - by)) - c.frames))
      return n ? [settle(p, put(x, j, before ? { frames: c.frames + n } : { skip: c.skip - n, frames: c.frames + n }), j), n] : [x, 0]
    }
    const [a, n] = give(bare, i - 1, time, true), [b, m] = give(a, i, time - n, false)
    if (n + m === time) return { draft: b }
    if (rulesOf(p).fill === 'always') return { why: 'The shots beside it have no film left to take its time, and every moment of your voice needs a picture. Swap it instead.' }
    return totalOf(bare) < LEAST_FRAMES ? { why: 'The reel would be shorter than 3 seconds.' } : { draft: onHit(p, d, bare), note: 'The shots beside it have no film left to take its time, so the reel is shorter now.' }
  }
  return totalOf(bare) < LEAST_FRAMES ? { why: 'The reel would be shorter than 3 seconds.' } : { draft: onHit(p, d, bare) }
}
/** A cut to another place. The places keep their lengths, so every cut stays on its beat; where a film is too short for its new place, the shots keep their own */
export function move(p: ReelPanel, d: Draft, from: number, to: number, way: Way): Done {
  if (from === to || !d.cuts[from] || !d.cuts[to]) return { draft: d }
  const cuts = [...d.cuts], [c] = cuts.splice(from, 1); cuts.splice(to, 0, c)
  const own: Draft = { ...d, cuts }
  if (!way.fill) return { draft: own }
  const placed: Draft = { ...d, cuts: cuts.map((c, k) => ({ ...c, frames: d.cuts[k].frames })) }, short = placed.cuts.findIndex((c, k) => c.frames > cuts[k].frames && mostOf(p, own, k) < c.frames)
  if (short >= 0) return { draft: own, note: `Shot ${short + 1} has too little film for its new place, so each shot kept its own length.` }
  return { draft: settle(p, placed, ...placed.cuts.flatMap((c, k) => c.frames !== cuts[k].frames ? [k] : [])) }
}
/** Another moment in a cut's place, as long as the one that was there */
export function swap(p: ReelPanel, d: Draft, i: number, window: string): Done {
  const c = d.cuts[i], own = window === p.cuts[c.n].window, m = own ? null : p.moments.find(m => m.window === window)
  if (!own && !m) return { why: 'That moment is not there any more.' }
  if (m?.lock) return { why: m.lock }
  if (hangs(p, { window })) return { draft: put(d, i, { window, skip: 0, slide_ms: 0 }) }
  if (d.cuts.some((x, j) => j !== i && x.window === window)) return { why: 'That moment is in the reel already.' }
  const next = put(d, i, { window, skip: 0, slide_ms: 0 }), most = mostOf(p, next, i)
  if (most < c.frames * slowestOf(p)) return { why: `That moment is too short: it has film for ${secs(most)}, and this place is ${secs(c.frames)}.` }
  return { draft: settle(p, next, i), ...(most < c.frames ? { note: 'That moment is a little short for this place, so it runs slower.' } : {}) }
}
/** Moments free to take a place, the ones long enough first */
export const freeFor = (p: ReelPanel, d: Draft, i: number) => [...standsIn(p, d, i), ...p.moments.filter(m => !m.camera && !d.cuts.some(c => c.window === m.window) && !d.cuts.some((c, j) => { if (j === i || hangs(p, c)) return false; const s = sourceOf(p, c), b = spanOf(partsOf(p, c)); return s.clip === m.clip && Math.min(b.end_ms, m.end_ms) - Math.max(b.start_ms, m.start_ms) > 100 }))]
/** Where in its clip the cut begins */
export function slideTo(p: ReelPanel, d: Draft, i: number, start_ms: number): Done {
  if (hangs(p, d.cuts[i])) return { draft: d }
  const c = d.cuts[i], now = spanOf(partsOf(p, c)), room = roomOf(p, d, i), to = Math.max(room.start_ms, Math.min(room.end_ms - (now.end_ms - now.start_ms), start_ms)), by = Math.round(to - spanOf(rawParts(p, c)).start_ms)
  return Math.abs(by) < 1 ? { draft: d } : { draft: put(d, i, { slide_ms: c.slide_ms + by }) }
}
/** Every cut as it is played: where in the reel, and what of which clip */
export function laid(p: ReelPanel, d: Draft) {
  let at = 0
  // (the song's big moment stays where it is in the song, whichever shot stands there now)
  const hit = p.cuts.findIndex(c => c.drop), other = d.song.use ? songOf(p, d) : null, big = !d.song.on ? -99 : other ? other.drop_ms == null ? -99 : (other.drop_ms - d.from_ms) * 30 / 1000 : hit < 0 ? -99 : p.cuts.slice(0, hit).reduce((a, c) => a + c.frames, 0) - (d.from_ms - p.from_ms) * 30 / 1000
  const beats = beatsIn(p, d)
  return d.cuts.map((c, i) => { const { drop: _, ...s } = sourceOf(p, c), enter = wayOf(p, d, i), fx = fxFor(fxOf(p, c), p.cuts[c.n].fx?.filter(f => !other || !['strobe', 'zoom_pulse', 'split'].includes(f.id)).map(f => f.at ? { ...f, at: f.at.map(x => x - c.skip).filter(x => x >= 0 && x < c.frames) } : f), { frames: c.frames, enter, beats: beats.map(b => b - at).filter(b => b >= 0 && b < c.frames) }), out = { ...s, enter, fx, /** Only where it is another than in the video there is: that one's colours are not known here */ look: ownLook(p, c) ?? d.look ?? p.look, ...(Math.abs(at - big) <= 2 ? { drop: true as const } : {}), i, n: c.n, window: c.window, from: at, frames: c.frames, parts: partsOf(p, c), swapped: !!momentOf(p, c), ...hung(p, c, at, d.from_ms) }; at += c.frames; return out })
}
/** A picture that hangs on where it stands. views: the stretches of film it is made of, one after another */
function hung(p: ReelPanel, c: DraftCut, at: number, from_ms: number): { views?: View[]; clip?: string; parts?: Part[] } {
  if (!hangs(p, c)) return {}
  const views = viewsAt(p, c, at, from_ms), { clip, x, box, parts } = views[0], same = views.length === 1
  return { views, ...{ clip, x, box }, parts: same ? parts : views.filter(v => v.clip === clip).flatMap(v => v.parts) }
}
export type Laid = ReturnType<typeof laid>[number]
/** What is played, one stretch of film after another: the cuts, a speaker's place parted where their speech jumps */
export const played = (cuts: Laid[]): Laid[] => cuts.flatMap(c => (c.views?.length ?? 0) > 1 ? c.views!.map(v => ({ ...c, ...v })) : [c])
/** The moment of its clip a cut shows at its picture k, and how fast it runs there */
export function filmAt(parts: Part[], k: number): { ms: number; rate: number } {
  let at = 0
  for (const [i, x] of parts.entries()) { if (k < at + x.frames || i === parts.length - 1) { const per = (x.end_ms - x.start_ms) / x.frames; return { ms: x.start_ms + (k - at) * per, rate: per * 30 / 1000 } } at += x.frames }
  return { ms: 0, rate: 1 }
}
/** The reel cut to another song, or to its own again: the same shots, every edge on the beat nearest to it, the hit on the hit */
export function pickSong(p: ReelPanel, d: Draft, name: string): Done {
  const { use: _, ...own } = d.song, back = name === p.song?.name, s = back ? p.song : p.songs?.find(s => s.name === name)
  if (!s) return { why: 'That song is not there any more.' }
  const cuts = laid(p, d), hit = cuts.findIndex(c => c.i > 0 && c.drop), was = p.cuts.findIndex(c => c.drop)
  const drop_ms = 'drop_ms' in s ? (s.drop_ms as number | null) : was > 0 ? p.from_ms + p.cuts.slice(0, was).reduce((a, c) => a + c.frames, 0) * 1000 / 30 : null
  const x = onBeats(d.cuts.map(c => c.frames), hit > 0 ? hit : d.song.use?.own ? d.cuts.findIndex(c => c.n === was) : -1, { beats: s.beats, drop_ms, seconds: s.seconds }, d.cuts.map((_, i) => mostOf(p, d, i)))
  const next: Draft = { ...d, from_ms: x.from_ms, song: { ...own, on: true, ...(back ? {} : { use: { name } }) }, cuts: d.cuts.map((c, i) => ({ ...c, frames: x.frames[i] })) }
  // (back to its own song with nothing else done to it: as it was made)
  if (back) { const first = firstDraft(p), bare = { ...next, from_ms: first.from_ms, cuts: next.cuts.map((c, i) => ({ ...c, frames: first.cuts[i]?.frames ?? c.frames, slide_ms: 0 })) }; if (next.cuts.length === first.cuts.length && sameDraft(bare, { ...first, titles: next.titles, end: next.end, song: next.song, ...(next.look ? { look: next.look } : {}) })) return { draft: { ...bare } } }
  // (what they had chosen on a shot that has no room for it at its new length: off, and said. The worker does the same for a song of theirs)
  const lost: string[] = []
  next.cuts = next.cuts.map((c, i) => {
    if (!c.fx) return c
    const had = p.cuts[c.n].fx?.map(f => f.id) ?? [], fx = c.fx.filter(id => had.includes(id) || !fxWhy(id, { frames: c.frames, enter: wayOf(p, next, i), heard: false })), { fx: _f, ...bare } = c
    lost.push(...c.fx.filter(id => !fx.includes(id)).map(id => `“${fxName(id)}” is off shot ${i + 1}: the shot got too short for it.`))
    return fx.length === c.fx.length ? c : fx.length === had.length && fx.every(id => had.includes(id)) ? bare : { ...c, fx }
  })
  if (next.cuts.some(c => c.enter)) for (let k; (k = flashes(p, next)) !== null;) { next.cuts = next.cuts.map((c, i) => i === k ? { ...c, enter: 'cut' } : c); lost.push(`Shot ${k + 1} has a plain cut now: more than three flashes in a second hurt the eyes.`) }
  return { draft: settle(p, next, ...next.cuts.map((_, i) => i)), ...(lost.length ? { note: lost.join(' ') } : {}) }
}
/** A song of theirs, sent with this change */
export const sendSong = (d: Draft, song: { key: string; name: string } | null): Draft => { const { use: _, ...own } = d.song; return { ...d, song: song ? { ...own, on: true, use: { own: true, ...song } } : own } }
/** What was changed, for the button and the list of versions */
export function changesOf(p: ReelPanel, d: Draft): string[] {
  if (kindOf(p) !== 'music') return changedHere(p, d)
  const was = firstDraft(p), n = (k: number, what: string) => k ? [`${k} shot${k === 1 ? '' : 's'} ${what}`] : [], left = d.cuts.map(c => c.n), kept = d.cuts.filter(c => !momentOf(p, c)), words = d.titles.filter(t => t.n === null ? t.on && t.text.trim() : JSON.stringify(t) !== JSON.stringify(was.titles[t.n])).length
  return [...n(p.cuts.length - d.cuts.length, 'out'), ...n(d.cuts.length - kept.length, 'swapped'), ...(d.song.use ? [] : n(kept.filter(c => c.frames !== p.cuts[c.n].frames || c.skip).length, 'longer or shorter')), ...n(d.cuts.filter(c => c.speed).length, 'slower or faster'), ...n(kept.filter(c => c.slide_ms && !c.speed && !c.skip && c.frames === p.cuts[c.n].frames).length, 'begun elsewhere'), ...(left.some((x, i) => i && x < left[i - 1]) ? ['another order'] : []), ...n(d.cuts.filter(c => c.enter).length, 'come in another way').map(x => x.replace(/^1 shot come /, '1 shot comes ')), ...n(d.cuts.filter(c => c.fx).length, 'with other effects'), ...(d.look ? ['the colours'] : []), ...n(d.cuts.filter(c => c.look).length, 'with other colours'),
    ...(words || JSON.stringify(d.end) !== JSON.stringify(was.end) ? ['words'] : []), ...(JSON.stringify(d.song) !== JSON.stringify(was.song) ? [d.song.use ? 'another song' : 'song'] : [])]
}
