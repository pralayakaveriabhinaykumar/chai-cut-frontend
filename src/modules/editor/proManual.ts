// Hand edits kept through a chat change (spec 008 stage 7). A chat change makes the edit again from its decision files;
// what the creator changed by hand in the editor lives only in the clip's rows. So before a change is sent, the clip as
// it is now is compared with the clip as the Pro edit made it (clip_ai_made, kept by the worker's pro_edit_clip) and the
// differences are written as the worker's `manual` (lib/proEditManual.ts applyManual), by elements.json's numbers. The
// worker applies them first, then the change. What `manual` cannot carry is listed, so the creator is told.

import { graphicFields, graphicName } from '@/lib/shared/graphics'
import { audioKind } from './proSimple'
import { brollItems } from './proBroll'
import { isCaptionGraphic, type TypePhrase } from './proWords'

/** The edit's elements (the worker's lib/proEditManual.ts Elements) */
export interface Elements {
  caption_language: 'roman' | 'native'
  captions: { from: number; to: number; start_ms: number; end_ms: number; text: string }[]
  graphics: { n: number; template: string; start_ms: number; end_ms: number; placed: boolean; off: boolean; fields: { path: string; label: string; value: string }[] }[]
  broll: { n: number; start_ms: number; end_ms: number; idea: string; kind: string; off: boolean }[]
  music: { on: boolean; mood: string | null; volume_db: number | null }
  end_card: { text: string; subtitle: string; cta: string } | null
}

/** The worker's ManualEdits, with stage 7's additions (music adjust_db / file_key, sounds) */
export interface ManualEdits {
  captions?: { from: number; to: number; text: string }[]
  graphics?: { n: number; off?: boolean; fields?: Record<string, string> }[]
  broll?: { n: number; off: boolean; own_key?: string }[]
  music?: { on?: boolean; volume_db?: number; adjust_db?: number; file_key?: string }
  sounds?: { on?: boolean; adjust_db?: number }
  end_card?: { off?: boolean; text?: string; subtitle?: string; cta?: string }
}

type Spec = { template?: string; data?: Record<string, unknown>; look?: unknown; [k: string]: unknown }
type Graphic = { edited?: boolean; behind?: boolean; spec?: Spec | null; [k: string]: unknown }
type Overlay = { id: string; start_ms: number; end_ms: number; source_offset_ms?: number | null; hidden?: boolean; graphic?: Graphic | null }
type Box = { source_video_id: string | null; source_offset_ms?: number | null; graphic?: Graphic | null; [k: string]: unknown }
type Segment = { id: string; start_ms: number; end_ms: number; video_offset_ms?: number | null; crop_boxes: Box[] }
type Track = { storage_path: string; start_ms: number; end_ms?: number | null; volume: number; muted?: boolean | null }
/** The clip's rows that hand edits change */
export type ClipState = { overlays: Overlay[]; segments: Segment[]; audio: Track[] }

const near = (a: number, b: number, ms: number) => Math.abs(a - b) <= ms
const db = (now: number, was: number) => Math.round(20 * Math.log10(now / was))
const fieldMap = (spec: Spec | null | undefined) => new Map(graphicFields(spec as never).map(f => [f.path, f.value]))
const lookOf = (g: Graphic | null | undefined) => JSON.stringify({ look: g?.spec?.look ?? null, edits: (g?.spec?.data as { _edits?: unknown } | undefined)?._edits ?? null })

/** Graphics on top (cards, big words — not captions) and the full-screen / split ones in the video's parts */
function graphicsOf(c: ClipState, mainVideoId: string) {
  const out: { key: string; template: string; start_ms: number; g: Graphic }[] = []
  for (const o of c.overlays) if (o.graphic?.spec && !o.hidden && !isCaptionGraphic(o.graphic as never)) out.push({ key: `o:${o.id}`, template: String(o.graphic.spec.template ?? ''), start_ms: o.start_ms, g: o.graphic })
  const scenes = new Map<string, { key: string; template: string; start_ms: number; g: Graphic }>()
  for (const s of c.segments) for (const b of s.crop_boxes) {
    if (!b.graphic?.spec || !b.source_video_id || b.source_video_id === mainVideoId) continue
    const had = scenes.get(b.source_video_id)
    if (had) { had.start_ms = Math.min(had.start_ms, s.start_ms); if (b.graphic.edited) had.g = b.graphic }
    else scenes.set(b.source_video_id, { key: `s:${b.source_video_id}`, template: String(b.graphic.spec.template ?? ''), start_ms: s.start_ms, g: b.graphic })
  }
  return [...out, ...scenes.values()]
}

/** Every caption word now on the clip, at clip time */
function captionWords(c: ClipState) {
  const out: { t: number; text: string; edited: boolean }[] = []
  for (const o of c.overlays) {
    if (o.hidden || !isCaptionGraphic(o.graphic as never)) continue
    const shift = o.start_ms - (o.source_offset_ms ?? 0)
    const phrases = (o.graphic?.spec?.data?.phrases ?? []) as TypePhrase[]
    for (const p of phrases) for (const w of p.words) out.push({ t: shift + w.at, text: String(w.text ?? ''), edited: !!o.graphic?.edited })
  }
  return out.sort((a, b) => a.t - b.t)
}

export function manualFromClip(el: Elements, made: ClipState, now: ClipState, opts: { mainVideoId: string; userId: string; keyOf: (videoId: string) => string | null }): { manual: ManualEdits; notKept: string[] } {
  const manual: ManualEdits = {}
  const notKept: string[] = []

  // ── captions: each elements line gets the words now said in it (lines are split differently in the editor) ──
  const starts = [...el.captions].sort((a, b) => a.start_ms - b.start_ms)
  const lineOf = (t: number) => { let k = -1; for (let i = 0; i < starts.length; i++) if (starts[i].start_ms <= t + 120) k = i; return k }
  const byLine = new Map<number, { words: string[]; edited: boolean }>()
  for (const w of captionWords(now)) {
    const k = lineOf(w.t)
    if (k < 0) continue
    const l = byLine.get(k) ?? { words: [], edited: false }
    l.words.push(w.text); l.edited ||= w.edited
    byLine.set(k, l)
  }
  const captions: NonNullable<ManualEdits['captions']> = []
  for (const [k, l] of [...byLine.entries()].sort((a, b) => a[0] - b[0])) {
    const text = l.words.join(' ').replace(/\s+/g, ' ').trim()
    if (l.edited && text !== starts[k].text.trim()) captions.push({ from: starts[k].from, to: starts[k].to, text })
  }
  if (captions.length) manual.captions = captions

  // ── graphics and the end card ──
  const was = graphicsOf(made, opts.mainVideoId), is = graphicsOf(now, opts.mainVideoId)
  const graphics: NonNullable<ManualEdits['graphics']> = []
  for (const m of was) {
    const n = is.find(x => x.key === m.key) ?? is.find(x => x.template === m.template && near(x.start_ms, m.start_ms, 300))
    const name = graphicName(m.g.spec as never)
    if (m.template === 'endcard') {
      if (!n) { manual.end_card = { off: true }; continue }
      const a = (m.g.spec?.data ?? {}) as Record<string, unknown>, b = (n.g.spec?.data ?? {}) as Record<string, unknown>
      const end: NonNullable<ManualEdits['end_card']> = {}
      for (const k of ['text', 'subtitle', 'cta'] as const) if (String(b[k] ?? '') !== String(a[k] ?? '')) end[k] = String(b[k] ?? '')
      if (Object.keys(end).length) manual.end_card = end
      if (lookOf(n.g) !== lookOf(m.g)) notKept.push(`the colours of the ${name}`)
      continue
    }
    const e = el.graphics.find(x => x.placed && x.template === m.template && near(x.start_ms, m.start_ms, 500))
    if (!n) { if (e) graphics.push({ n: e.n, off: true }); else notKept.push(`taking out the ${name}`); continue }
    if (!n.g.edited) continue
    const before = fieldMap(m.g.spec), after = fieldMap(n.g.spec)
    const fields: Record<string, string> = {}
    for (const [path, value] of after) if (before.get(path) !== value) fields[path] = value
    if (Object.keys(fields).length) { if (e) graphics.push({ n: e.n, fields }); else notKept.push(`the words of the ${name}`) }
    if (lookOf(n.g) !== lookOf(m.g)) notKept.push(`the colours of the ${name}`)
  }
  if (graphics.length) manual.graphics = graphics.sort((a, b) => a.n - b.n)

  // ── B-roll ──
  const shotsOf = (c: ClipState) => c.segments.filter(s => s.video_offset_ms == null && s.crop_boxes[0]?.source_video_id && s.crop_boxes[0].source_video_id !== opts.mainVideoId)
  const bWas = brollItems(shotsOf(made) as never), bIs = brollItems(shotsOf(now) as never)
  const broll: NonNullable<ManualEdits['broll']> = []
  for (const m of bWas) {
    const n = bIs.find(x => near(x.start_ms, m.start_ms, 150))
    const e = el.broll.find(x => near(x.start_ms, m.start_ms, 400))
    if (!n) { if (e) broll.push({ n: e.n, off: true }); else notKept.push(`taking out B-roll ${m.n}`); continue }
    if (n.videoId === m.videoId) continue
    const key = opts.keyOf(n.videoId)
    if (e && key && key.startsWith(`raw/${opts.userId}/`)) broll.push({ n: e.n, off: false, own_key: key })
    else notKept.push(`the clip in B-roll ${m.n}`)
  }
  if (broll.length) manual.broll = broll.sort((a, b) => a.n - b.n)

  // ── music and the sound effects ──
  const len = (t: Track) => (t.end_ms ?? Infinity) - t.start_ms
  const songWas = made.audio.find(t => audioKind(len(t)) === 'music')
  if (songWas) {
    const same = now.audio.find(t => t.storage_path === songWas.storage_path)
    const song = same ?? now.audio.find(t => audioKind(len(t)) === 'music')
    const music: NonNullable<ManualEdits['music']> = {}
    if (!song || song.muted) music.on = false
    else {
      if (!same) { if (song.storage_path.startsWith(`audio/${opts.userId}/`)) music.file_key = song.storage_path; else notKept.push('the new song') }
      if (songWas.volume > 0 && song.volume > 0) { const d = db(song.volume, songWas.volume); if (d) music.adjust_db = d }
    }
    if (Object.keys(music).length) manual.music = music
  }
  const fxWas = made.audio.filter(t => audioKind(len(t)) === 'sound')
  if (fxWas.length) {
    const fxIs = fxWas.map(m => now.audio.find(t => t.storage_path === m.storage_path && near(t.start_ms, m.start_ms, 50)) ?? null)
    const sounds: NonNullable<ManualEdits['sounds']> = {}
    if (fxIs.every(t => !t || t.muted)) sounds.on = false
    else {
      const top = (l: (Track | null)[]) => l.reduce((x, t) => Math.max(x, t && !t.muted ? t.volume : 0), 0)
      const a = top(fxWas), b = top(fxIs)
      if (a > 0 && b > 0) { const d = db(b, a); if (d) sounds.adjust_db = d }
    }
    if (Object.keys(sounds).length) manual.sounds = sounds
  }
  return { manual, notKept }
}
