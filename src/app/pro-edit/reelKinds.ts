/**
 * "Edit video" for the Pro edits that are not cut to music: a reel under a voice (voice, vlog), a dance on its own recording (dance) and a
 * tutorial (steps). They use the list of a reel (reelCuts.ts); here is what each of them allows and what it is changed by. The worker has
 * the last word on every list (its src/lib/voicePanel.ts, dancePanel.ts, tutorialPanel.ts).
 */
import { fewest, firstDraft, laid, longestOf, mostOf, partsOf, secs, spanOf, startOf, totalOf, LEAST, type Box, type Done, type Draft, type DraftCut, type Laid, type Moment, type Part, type ReelPanel, type TitleNow } from './reelCuts'

export type Kind = 'music' | 'voice' | 'vlog' | 'dance' | 'steps'
export const kindOf = (p: ReelPanel): Kind => p.kind ?? 'music'
interface Rules {
  /** Its shots, and one of them */ tab: string; one: string
  /** Who takes the time of a shot that gets shorter: as they choose, always the shot beside it, or never */ fill: 'choose' | 'always' | 'never'
  /** Shots may change places, and be another picture */ move: boolean; swap: boolean
  /** What edges go to, in words. None: they go anywhere */ point?: { to: string; stay: string }
  /** What is said on top, before anything is changed */ about: string
  /** What stays as it is, said on every shot */ fixed?: string
  words: string; song: string
}
const VOICE = { tab: 'Shots', one: 'Shot', fill: 'always', move: true, swap: true, point: { to: 'end of a phrase', stay: 'Change the picture where a phrase ends' }, words: 'Words', song: 'Song' } as const
const RULES: Record<Kind, Rules> = {
  music: { tab: 'Shots', one: 'Shot', fill: 'choose', move: true, swap: true, point: { to: 'beat', stay: 'Stay on the beat' }, about: 'Change the shots, the words and the song. The reel you have now stays.', words: 'Words', song: 'Song' },
  voice: { ...VOICE, about: 'Change the shots under your voice, the names and the song. The reel you have now stays.', fixed: 'Your voice stays as it is, and every moment of it has a picture: when a shot gets shorter, the one beside it gets longer.' },
  vlog: { ...VOICE, about: 'Choose where you are seen and what is shown over your voice. The video you have now stays.', fixed: 'What you say stays as it is. Where you are seen, it is always the moment you are heard.' },
  dance: { tab: 'Shots', one: 'Shot', fill: 'choose', move: true, swap: true, point: { to: 'beat', stay: 'Stay on the beat' }, about: 'Change what is seen, the words and where it begins. The reel you have now stays.', fixed: 'Your recording is never cut. A camera always shows the moment you hear.', words: 'Words', song: 'Sound' },
  steps: { tab: 'Steps', one: 'Part', fill: 'never', move: false, swap: false, about: 'Make the steps shorter, take them out, and change the titles. The video you have now stays.', fixed: 'The steps stay in the order you did them, and each shows what you did there.', words: 'Titles', song: 'Song' },
}
export const rulesOf = (p: ReelPanel): Rules => RULES[kindOf(p)]
/** Edges of a tutorial that is explained go to the gaps between words, always */
export const byWord = (p: ReelPanel) => kindOf(p) === 'steps' && !!p.spoken
/** The most cuts its worker takes: never fewer than the reel has */
export const mostCuts = (p: ReelPanel) => Math.max(kindOf(p) === 'music' || kindOf(p) === 'dance' ? 60 : 100, p.cuts.length)
export const underVoice = (p: ReelPanel) => kindOf(p) === 'voice' || kindOf(p) === 'vlog'

// ── Pictures that hang on where they stand ───────────────────────────────────

const FACE = 'face', ms = (frames: number) => frames * 1000 / 30, cam = (window: string) => /^(?:\d+:)?(cam\d+)$/.exec(window)?.[1]
export const isYou = (p: ReelPanel, c: { window: string }) => kindOf(p) === 'vlog' && c.window.startsWith(FACE)
export const isCamera = (p: ReelPanel, c: { window: string }) => kindOf(p) === 'dance' && !!cam(c.window)
/** What it shows is worked out from its place in the reel: it is never slid or slowed */
export const hangs = (p: ReelPanel, c: { window: string }) => isYou(p, c) || isCamera(p, c)
/** The speaker as a moment that can stand anywhere */
export const youMoment = (p: ReelPanel): Moment => { const y = p.you![0]; return { window: FACE, clip: y.clip, shot: y.shot, what: 'You, saying it', start_ms: y.start_ms, end_ms: y.end_ms, room: { start_ms: 0, end_ms: 4e7 }, x: y.x, box: y.box } }
const cameraOf = (p: ReelPanel, window: string) => p.moments.find(m => m.camera && m.window === cam(window))
/** One stretch of film inside a cut: the speaker's place has more than one where their speech jumps */
export interface View { from: number; frames: number; clip: string; x: [number, number]; box: Box; parts: Part[] }
/** The speaker from picture a to picture b (the worker's own `facesFor`): the moment of their clip that is heard there */
export function youFrom(p: ReelPanel, a: number, b: number): View[] {
  const you = p.you!, words = p.voice?.words ?? [], view = (k: number, from: number, to: number): View => { const y = you[k], start = y.start_ms + ms(from) - y.at_ms; return { from, frames: to - from, clip: y.clip, x: y.x, box: y.box, parts: [{ start_ms: start, end_ms: start + ms(to - from), frames: to - from }] } }
  const said = (k: number) => words.some(w => { const mid = (w.start_ms + w.end_ms) / 2; return mid >= you[k].at_ms - 1 && mid < (you[k + 1]?.at_ms ?? Infinity) - 1 && Math.min(w.end_ms, ms(b)) > Math.max(w.start_ms, ms(a)) })
  const out: { k: number; from: number; to: number }[] = []
  you.forEach((y, k) => {
    if (!said(k)) return
    const last = out.at(-1), at = Math.round(y.at_ms * 30 / 1000), l = last && you[last.k]
    if (last && l && l.clip === y.clip && Math.abs(l.start_ms + y.at_ms - l.at_ms - y.start_ms) < 20) return
    if (last) last.to = at
    out.push({ k, from: last ? at : a, to: b })
  })
  if (!out.length) { const mid = ms((a + b) / 2); out.push({ k: you.reduce((x, y, i) => Math.abs(y.at_ms - mid) < Math.abs(you[x].at_ms - mid) ? i : x, 0), from: a, to: b }) }
  return out.filter(v => v.to > v.from).map(v => view(v.k, v.from, v.to))
}
/** The pictures of a place that hangs on where it stands */
export function viewsAt(p: ReelPanel, c: DraftCut, from: number, from_ms: number): View[] {
  if (isYou(p, c)) return youFrom(p, from, from + c.frames)
  const m = cameraOf(p, c.window), own = p.cuts[c.n], mine = cam(own.window) === cam(c.window), start = from_ms + ms(from) + (m?.offset_ms ?? 0)
  return [{ from, frames: c.frames, clip: m?.clip ?? own.clip, x: mine || !m ? own.x : m.x, box: mine || !m ? own.box : m.box, parts: [{ start_ms: Math.round(start), end_ms: Math.round(start + ms(c.frames)), frames: c.frames }] }]
}
/** Why a camera cannot be seen there. Null: it can */
function cameraWhy(p: ReelPanel, c: Laid): string | null {
  const s = spanOf(c.parts), own = p.cuts[c.n], mine = cam(own.window) === cam(c.window), m = cameraOf(p, c.window), lock = mine ? own.lock : m?.lock
  if (s.start_ms < -1 || s.end_ms > (p.clips[c.clip]?.duration_ms ?? Infinity) + 34) return 'that camera was not filming at that moment. Take the other one there.'
  return lock && !(mine && s.start_ms >= own.room.start_ms - 34 && s.end_ms <= own.room.end_ms + 34) ? 'something private may be read there. Ask for it in the chat: I check it and blur what is private.' : null
}

// ── Changes only these kinds have ────────────────────────────────────────────

const near = (points: number[], frame: number) => points.reduce((a, b) => Math.abs(b - frame) < Math.abs(a - frame) ? b : a, frame + 1e6)
/** Another picture over a part of a shot: the speaker, or the camera, is seen before it and after it. `at`: where it begins */
export function cover(p: ReelPanel, d: Draft, i: number, window: string, at: number, points: number[]): Done {
  const c = d.cuts[i], a = startOf(d, i), b = a + c.frames, whole = (frames: number): Draft => ({ ...d, cuts: d.cuts.map((x, j) => j === i ? { n: c.n, window, skip: 0, frames, slide_ms: 0 } : x) })
  const most = isCamera(p, { window }) ? 60 : Math.min(60, mostOf(p, whole(c.frames), i)), snap = (f: number, lo: number, hi: number) => { const x = near(points, f); return Math.max(lo, Math.min(hi, Math.abs(x - f) < 16 ? x : f)) }
  if (most < Math.min(24, c.frames)) return { why: 'That moment is too short to be seen here.' }
  // (no room for it with something on both sides: it takes all of the place)
  if (c.frames < 24 + 2 * LEAST) return most < c.frames ? { why: `That moment has film for ${secs(most)}, and this place is ${secs(c.frames)}.` } : { draft: whole(c.frames) }
  const from = snap(Math.round(at), a + LEAST, b - LEAST - 24), to = Math.min(snap(from + most, from + 24, b - LEAST), from + most), piece = (from: number, to: number, w: string): DraftCut => ({ n: c.n, window: w, skip: 0, frames: to - from, slide_ms: 0 })
  return { draft: { ...d, cuts: d.cuts.flatMap((x, j) => j === i ? [piece(a, from, c.window), piece(from, to, window), piece(to, b, c.window)] : [x]) } }
}
/** The speaker, or the camera beside it, in place of what lies over them: one place again where it was one */
export function uncover(p: ReelPanel, d: Draft, i: number): Done {
  const c = d.cuts[i], vlog = kindOf(p) === 'vlog', beside = [d.cuts[i - 1], d.cuts[i + 1]].find(x => x && hangs(p, x)), window = vlog ? isYou(p, p.cuts[c.n]) ? p.cuts[c.n].window : FACE : beside?.window
  if (!window) return { why: 'There is no camera beside it to be seen here. Swap it instead.' }
  const cuts: DraftCut[] = []
  for (const x of d.cuts.map((x, j) => j === i ? { n: vlog ? c.n : beside!.n, window, skip: 0, frames: c.frames, slide_ms: 0 } : x)) { const l = cuts.at(-1); if (l && l.n === x.n && l.window === x.window && hangs(p, x)) l.frames += x.frames; else cuts.push({ ...x }) }
  return { draft: { ...d, cuts } }
}

/** A tutorial's step, by the window of its parts */
export const stepOf = (window: string) => window === 'opening' ? -1 : Number(/step(\d+)$/.exec(window)?.[1] ?? NaN)
/** The step comes back whole: nothing of it is changed by hand */
export const isWhole = (p: ReelPanel, c: { n: number; window: string }) => kindOf(p) === 'steps' && c.window !== p.cuts[c.n].window
const stepsIn = (d: Draft) => new Set(d.cuts.map(c => stepOf(c.window)).filter(s => s >= 0))
const nameOf = (p: ReelPanel, window: string) => { const what = p.cuts.find(c => c.window === window)?.what ?? p.moments.find(m => m.window === window)?.what; return window === 'opening' ? 'the opening' : what ? `“${what}”` : 'that step' }
export const fewSteps = (p: ReelPanel, d: Draft, window: string) => stepOf(window) >= 0 && stepsIn(d).size <= (p.least_steps ?? 1)
export function takeStep(p: ReelPanel, d: Draft, window: string): Done {
  if (fewSteps(p, d, window)) return { why: `A tutorial needs at least ${(p.least_steps ?? 1) === 1 ? 'one step' : `${p.least_steps} steps`}.` }
  return { draft: { ...d, cuts: d.cuts.filter(c => c.window !== window) } }
}
/** Why this part cannot go alone. Null: it can */
export function partWhy(p: ReelPanel, d: Draft, i: number): string | null {
  const c = d.cuts[i], mine = d.cuts.filter(x => x.window === c.window)
  if (mine.length < 2 || isWhole(p, c)) return 'It is all there is of this step.'
  return c.window === 'opening' ? 'The opening is one stretch of what you say: shorten it at its ends, or take all of it out.' : p.cuts[c.n].ends_step ? 'The result of the step is seen here, so this part stays while the step is in.' : null
}
/** Steps that are out, in the order they were done */
export function stepsOut(p: ReelPanel, d: Draft): { window: string; what: string; clip: string; ms: number }[] {
  if (kindOf(p) !== 'steps') return []
  const all = [...p.cuts.map(c => ({ window: c.window, what: c.what, clip: c.clip, ms: c.parts[0].start_ms + 300 })), ...p.moments.map(m => ({ window: m.window, what: m.what, clip: m.clip, ms: m.at_ms ?? m.start_ms }))]
  return all.filter((x, i) => all.findIndex(y => y.window === x.window) === i && !d.cuts.some(c => c.window === x.window)).sort((a, b) => stepOf(a.window) - stepOf(b.window))
}
export function bringStep(p: ReelPanel, d: Draft, window: string): Done {
  const m = p.moments.find(m => m.window === window), at = d.cuts.findIndex(c => stepOf(c.window) > stepOf(window)), k = at < 0 ? d.cuts.length : at
  const own = firstDraft(p).cuts.filter(c => p.cuts[c.n].window === window), add = own.length ? own : m ? [{ n: (d.cuts[k] ?? d.cuts[k - 1]).n, window, skip: 0, frames: Math.max(LEAST, Math.min(longestOf(p), m.frames ?? 90)), slide_ms: 0 }] : []
  return add.length ? { draft: { ...d, cuts: [...d.cuts.slice(0, k), ...add, ...d.cuts.slice(k)] } } : { why: 'That step is not there any more.' }
}
/** Where an edge of a part may go, in pictures of the reel: beside a word, never inside one */
export function wordEdges(p: ReelPanel, d: Draft, i: number, edge: 'start' | 'end'): number[] {
  const c = d.cuts[i], own = p.cuts[c.n], part = partsOf(p, c)[0], per = (part.end_ms - part.start_ms) / part.frames, a = startOf(d, i)
  if (!own.words?.length) return []
  const taken = d.cuts.flatMap((x, j) => j !== i && x.window === c.window ? [spanOf(partsOf(p, x))] : [])
  const free = own.words.filter(w => !taken.some(t => (w.start_ms + w.end_ms) / 2 > t.start_ms && (w.start_ms + w.end_ms) / 2 < t.end_ms)), inside = free.filter(w => (w.start_ms + w.end_ms) / 2 >= part.start_ms && (w.start_ms + w.end_ms) / 2 <= part.end_ms), now = edge === 'end' ? inside.at(-1) : inside[0]
  // (the word it is at now: the edge as it stands. The pause beside it is laid anew by the worker, so moving into it changes nothing)
  return free.map(w => a + (w === now ? edge === 'end' ? c.frames : 0 : Math.round(((edge === 'end' ? Math.min(own.room.end_ms, w.end_ms + 60) : Math.max(own.room.start_ms, w.start_ms - 60)) - part.start_ms) / per)))
}

// ── Where the words lie ──────────────────────────────────────────────────────

/** The names over a voice (the worker's own `titlesOver`), and the titles of a tutorial's steps */
export function titlesOf(p: ReelPanel, d: Draft): TitleNow[] {
  const total = totalOf(d), now = laid(p, d), first = laid(p, firstDraft(p)), order = [...stepsIn(d)].sort((a, b) => a - b)
  return d.titles.flatMap((t): TitleNow[] => {
    const m = p.titles.find(x => x.n === t.n)
    if (!m) return []
    if (kindOf(p) === 'steps') {
      const goal = m.kind === 'goal', window = `step${m.n - 1}`, cuts = goal ? [] : now.filter(c => c.window === window), was = first.find(c => c.window === window)
      if (!goal && !cuts.length) return [{ ...t, kind: m.kind, from: -1, frames: 0, scene: m.scene, gone: true }]
      const from = goal ? m.from : cuts[0].from + Math.max(0, m.from - (was?.from ?? m.from)), end = goal ? total : cuts.at(-1)!.from + cuts.at(-1)!.frames, scene = m.scene && { ...m.scene, data: { ...m.scene.data, ...(goal ? {} : { n: order.indexOf(m.n - 1) + 1, of: order.length }) } }
      return [{ ...t, kind: m.kind, from, frames: Math.max(0, Math.min(m.frames || 80, end - from)), scene, ...(m.unseen ? { unseen: true as const } : {}) }]
    }
    const b = first.find(c => m.from >= c.from && m.from < c.from + c.frames) ?? first.at(-1)!, mine = now.filter(c => c.window === b.window), at = now.find(c => m.from >= c.from && m.from < c.from + c.frames), c = /\p{N}/u.test(m.text) ? at : mine.find(c => c === at) ?? mine[0]
    if (!c) return [{ ...t, kind: m.kind, from: -1, frames: 0, scene: m.scene, gone: true }]
    const from = c === at ? m.from : c.from + Math.min(3, Math.max(0, c.frames - 12)), long = m.from + m.frames > b.from + b.frames + 2
    return [{ ...t, kind: m.kind, from, frames: Math.max(Math.min(12, total - from), Math.min(m.frames, (long || c !== mine[0] ? total : c.from + c.frames) - from)), scene: m.scene }]
  })
}
/** What is said while a shot is seen */
export const saidIn = (p: ReelPanel, c: Pick<Laid, 'n' | 'from' | 'frames' | 'parts'>): string => p.voice?.words ? p.voice.words.filter(w => Math.min(w.end_ms, ms(c.from + c.frames)) - Math.max(w.start_ms, ms(c.from)) > 40).map(w => w.word).join(' ')
  : (p.cuts[c.n].words ?? []).filter(w => { const mid = (w.start_ms + w.end_ms) / 2, s = spanOf(c.parts); return mid >= s.start_ms && mid <= s.end_ms }).map(w => w.word).join(' ')

/** The whole words a part of a tutorial says: those most of which are in it */
const wordsOf = (p: ReelPanel, c: DraftCut) => { const s = spanOf(partsOf(p, c)); return (p.cuts[c.n].words ?? []).filter(w => { const mid = (w.start_ms + w.end_ms) / 2; return mid >= s.start_ms && mid <= s.end_ms }) }
/** The pause the worker leaves after the last word of a step, about */
const PAUSE_MS = 450

// ── Checks, and what was changed ─────────────────────────────────────────────

/** What stops this list from being made, in words. Null: nothing */
export function wrongHere(p: ReelPanel, d: Draft, twice: string | null): string | null {
  const total = totalOf(d), kind = kindOf(p), card = p.end && d.end?.on ? p.end.frames : 0
  if (d.cuts.length < fewest(p)) return 'One shot has to stay.'
  if (underVoice(p) && total !== p.fixed_frames) return `Your voice is ${secs(p.fixed_frames!)} long and the shots are ${secs(total)}: every moment of it needs a picture.`
  if (!underVoice(p) && total < 90) return `This would be ${secs(total)}. It has to be at least 3 seconds.`
  if (d.cuts.length > mostCuts(p)) return `That is too many ${kind === 'steps' ? 'parts' : 'shots'}: ${mostCuts(p)} at most.`
  if (twice) return twice
  if (kind === 'dance') {
    if (total > 1800) return `This reel would be ${secs(total)}. It can be 3 to 60 seconds.`
    if (d.from_ms + ms(total + card) > p.song!.seconds * 1000 + 50) return `Your recording ends before that${card ? ', with the last card over its end' : ''}. Make the reel shorter, or begin earlier in the recording.`
    for (const c of laid(p, d)) if (isCamera(p, c)) { const why = cameraWhy(p, c); if (why) return `Shot ${c.i + 1}: ${why}` }
  }
  if (kind === 'steps') for (const window of new Set(d.cuts.map(c => c.window))) {
    const mine = d.cuts.filter(c => c.window === window), last = mine.at(-1)!, own = p.cuts[last.n]
    if (p.spoken && !isWhole(p, last)) { const all = mine.flatMap(c => wordsOf(p, c).map(w => `${p.cuts[c.n].clip} ${w.start_ms}`)); if (new Set(all).size < all.length) return `Two parts of ${nameOf(p, window)} would say the same words: take one of them out.` }
    if (isWhole(p, last) || window === 'opening') continue
    const ends = p.spoken ? wordsOf(p, last).at(-1) : undefined, said = ends && ends !== wordsOf(p, firstDraft(p).cuts[last.n]).at(-1) ? ends : undefined
    // (where someone explains, it ends with the last whole word and the pause after it)
    if (own.needs_ms !== undefined && Math.min(spanOf(partsOf(p, last)).end_ms, said ? said.end_ms + PAUSE_MS : Infinity) < own.needs_ms - 34) return `The end of ${nameOf(p, window)} is where its result is seen: shorten the step before that, or take all of it out.`
    const title = d.titles.find(t => t.n === stepOf(window) + 1)
    if (title?.on && mine.some(c => c.skip || c.frames !== p.cuts[c.n].frames) && mine.reduce((n, c) => n + c.frames, 0) < 33) return `${nameOf(p, window)} would be over before its title is read. Leave it 1.1 s, or turn its title off.`
  }
  return null
}
/** What was changed, for the top of the page and the list of versions */
export function changedHere(p: ReelPanel, d: Draft): string[] {
  const was = firstDraft(p), n = (k: number, one: string, many: string) => k > 0 ? [`${k} ${k === 1 ? one : many}`] : [], had = new Set(p.cuts.map(c => c.window)), has = new Set(d.cuts.map(c => c.window)), solid = (w: string) => !hangs(p, { window: w })
  const out: string[] = [], same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  if (kindOf(p) === 'steps') {
    const gone = [...had].filter(w => !has.has(w)), cut = [...has].filter(w => had.has(w) && !same(d.cuts.filter(c => c.window === w), was.cuts.filter(c => c.window === w)))
    out.push(...(gone.includes('opening') ? ['the opening out'] : []), ...n(gone.filter(w => w !== 'opening').length, 'step out', 'steps out'), ...n([...has].filter(w => !had.has(w)).length, 'step back in', 'steps back in'), ...n(cut.length, 'step changed', 'steps changed'))
  } else {
    const gone = [...had].filter(w => solid(w) && !has.has(w)).length, came = [...has].filter(w => solid(w) && !had.has(w)).length, swaps = Math.min(gone, came), stay = d.cuts.filter(c => solid(c.window) && had.has(c.window)), at = stay.map(c => p.cuts.findIndex(x => x.window === c.window)), own = (c: DraftCut) => p.cuts[c.n]
    out.push(...n(gone - swaps, 'shot out', 'shots out'), ...n(swaps, 'shot swapped', 'shots swapped'), ...n(came - swaps, 'shot put in', 'shots put in'), ...n(stay.filter(c => c.frames !== own(c).frames || c.skip).length, 'shot longer or shorter', 'shots longer or shorter'), ...n(stay.filter(c => c.slide_ms && !c.skip && c.frames === own(c).frames).length, 'shot begun elsewhere', 'shots begun elsewhere'), ...(at.some((x, i) => i && x < at[i - 1]) ? ['another order'] : []))
    const hung = (x: Draft) => { let f = 0; return x.cuts.flatMap(c => { const from = f; f += c.frames; return hangs(p, c) ? [[from, c.frames, isYou(p, c) ? FACE : cam(c.window)]] : [] }) }
    if (!out.length && !same(hung(d), hung(was))) out.push(kindOf(p) === 'vlog' ? 'where you are seen' : 'which camera is seen')
  }
  if (Math.abs(d.from_ms - was.from_ms) >= 1) out.push('where it begins')
  if (!same(d.titles, was.titles) || !same(d.end, was.end)) out.push(kindOf(p) === 'steps' ? 'titles' : 'words')
  return [...out, ...(same(d.song, was.song) ? [] : ['song'])]
}
/** Where in a tutorial's recording the picture stands at picture k of a part (the worker's own `viewAt`) */
export function viewAt(path: { f: number; x: number; y: number; w: number }[] | undefined, k: number): { x: number; y: number; w: number } {
  if (!path?.length) return { x: 0.5, y: 0.5, w: 1 }
  if (k <= path[0].f) return path[0]
  for (const [i, b] of path.entries()) if (i && k <= b.f) { const a = path[i - 1], u = (k - a.f) / Math.max(1, b.f - a.f), t = u * u * u * (u * (6 * u - 15) + 10); return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, w: a.w * (b.w / a.w) ** t } }
  return path[path.length - 1]
}
/** Where a recording can begin so that the cuts still lie on its beats */
export function beginnings(p: ReelPanel, d: Draft): number[] {
  const beats = p.song?.beats ?? [], first = beats.find(b => b >= d.from_ms - 1), long = ms(totalOf(d) + (p.end && d.end?.on ? p.end.frames : 0))
  return first === undefined ? [d.from_ms] : [...new Set([...beats.map(b => Math.round(b - first + d.from_ms)), d.from_ms])].filter(x => x >= 0 && x + long <= p.song!.seconds * 1000 + 50).sort((a, b) => a - b)
}
/** Beside the free moments: the speaker, or the other cameras, that can stand in place i */
export const standsIn = (p: ReelPanel, d: Draft, i: number): Moment[] => kindOf(p) === 'vlog' ? isYou(p, d.cuts[i]) ? [] : [youMoment(p)] : kindOf(p) === 'dance' ? p.moments.filter(m => m.camera && m.window !== cam(d.cuts[i].window)) : []
