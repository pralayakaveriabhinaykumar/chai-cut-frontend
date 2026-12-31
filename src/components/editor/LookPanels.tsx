'use client'

import { Spinner } from '@/components/ui/spinner'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  enhanceSteps, enhanceWith, FINE_KEYS, goTo, gradeTable, lookAt, lookOf, LOOKS, measureColours, NO_FINE, NO_LOOK, suggestLooks, whatWasDone,
  type EnhanceStepId, type Fine, type Grade, type LookRead, type Tone,
} from '@/lib/shared/look'
import { canDrawLooks } from '@/modules/look/draw'
import { COLOUR_CREDITS, ENHANCE_VIDEO_CREDITS } from '@/lib/credits'
import { agree, askBeforeStep, sameChoice } from '@/modules/editor/enhance'
import { useConfirm } from './ConfirmDialog'
import { EnhancePanel } from './EnhancePanel'
import { almostSame, apart, enhanced, picOf, picsOf, picsOfFile, recolour, type Pic } from '@/modules/look/sample'
import { changedShots, seenShots, stepAlong, whereNeeded, whichNeed, type SeenShot } from '@/modules/look/changed'
import { msToLabel } from '@/modules/editor/utils'
import { usePlayerStore } from '@/modules/player/store'
import { checkFootage, makeEnhance, makeGrade, setLook, useLookStore } from '@/modules/look/store'

/**
 * Enhance video and Colour (owner, 31 Dec 2026): two tools, one on top of the other. Enhance puts right what is wrong with the footage, shot by
 * shot, and says what it did; Colour gives it a look. Both only keep a choice with the clip: the preview and the export draw it from the video as
 * filmed, so taking it off brings back exactly what was there.
 */

export interface LookPanelProps {
  clipId: string
  /** The clip's stretch of its video, ms */
  range: [number, number]
  /** The part of the timeline at the playhead, as a stretch of the video; null: the clip is one part */
  part: { a: number; b: number } | null
  videoUrl: string
  videoRef: React.RefObject<HTMLVideoElement | null>
  /** Where the clip's own video is on the timeline as edited, and what shows there */
  view: LookView
}
export interface LookView {
  /** A moment of the video (ms) on the timeline; null: cut out, or something else shows there */
  place: (videoMs: number) => number | null
  /** The moment of the video at a place on the timeline */
  source: (at: number) => number
  shows: (at: number) => 'own' | 'added' | 'graphic'
  /** Stops playing and goes there */
  seek: (at: number) => void
}

const muted = 'rgb(var(--ed-fg) / 0.55)'
const plain = { background: 'rgb(var(--ed-fg) / 0.06)', color: 'var(--ed-text)', boxShadow: 'inset 0 0 0 1px rgb(var(--ed-fg) / 0.1)' }
const main = { background: '#c8ff00', color: '#000' }
const BIG = 'min-h-10 px-3 flex items-center justify-center gap-2 rounded-lg text-[13px] font-bold transition-colors disabled:opacity-60'

function Choice<T extends string>({ label, value, options, onPick }: { label: string; value: T; options: { id: T; name: string }[]; onPick: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex gap-1 p-1 rounded-lg" style={{ background: 'rgb(var(--ed-fg) / 0.05)' }}>
      {options.map(o => (
        <button key={o.id} type="button" role="radio" aria-checked={value === o.id} onClick={() => onPick(o.id)}
          className="flex-1 min-h-8 rounded-md text-xs font-semibold transition-colors"
          style={value === o.id ? { background: 'rgb(var(--ed-fg) / 0.14)', color: 'var(--ed-text)' } : { color: muted }}>{o.name}</button>
      ))}
    </div>
  )
}

/** Shows the footage as filmed: held down, or switched with the keyboard */
function Before() {
  const before = useLookStore(s => s.before), set = (v: boolean) => useLookStore.setState({ before: v })
  useEffect(() => () => set(false), [])
  return (
    <button type="button" aria-pressed={before} className={BIG} style={before ? main : plain}
      onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); set(true) }} onPointerUp={() => set(false)} onPointerCancel={() => set(false)}
      onKeyDown={e => { if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) { e.preventDefault(); set(!before) } }} onContextMenu={e => e.preventDefault()}>
      {before ? 'Showing: before' : 'Hold to see before'}
    </button>
  )
}

function Where({ whole, onPick }: { whole: boolean; onPick: (whole: boolean) => void }) {
  return <Choice label="Where" value={whole ? 'all' : 'part'} onPick={v => onPick(v === 'all')} options={[{ id: 'all', name: 'Whole clip' }, { id: 'part', name: 'This part' }]} />
}
function NoPreview() {
  const broken = useLookStore(s => s.broken)
  return canDrawLooks() && !broken ? null : <p role="status" className="text-[11.5px] leading-relaxed" style={{ color: '#fbbf24' }}>This browser can&rsquo;t show it on the preview. It will be in the exported video.</p>
}
/** The footage at the playhead, small, taken again each time it stops somewhere new */
function useShownPic(videoRef: LookPanelProps['videoRef'], side?: number): Pic | null {
  const [pic, setPic] = useState<Pic | null>(null)
  useEffect(() => {
    const take = () => { const p = picOf(videoRef.current, side); if (p) setPic(p); return !!p }
    const v = videoRef.current, t = take() ? null : setInterval(() => { if (take()) clearInterval(t!) }, 500)
    const stopped = () => { if (v?.paused) take() }
    v?.addEventListener('seeked', stopped); v?.addEventListener('pause', stopped)
    return () => { if (t) clearInterval(t); v?.removeEventListener('seeked', stopped); v?.removeEventListener('pause', stopped) }
  }, [videoRef, side])
  return pic
}
function Picture({ pic, name }: { pic: Pic; name: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => { const c = ref.current; if (c) { c.width = pic.w; c.height = pic.h; c.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(pic.data), pic.w, pic.h), 0, 0) } }, [pic])
  return <figure className="flex flex-col gap-1 min-w-0"><canvas ref={ref} role="img" aria-label={name} className="w-full block rounded-md" style={{ maxHeight: 150, objectFit: 'contain', background: '#000' }} /><figcaption className="text-xs" style={{ color: muted }}>{name}</figcaption></figure>
}

// ── Enhance video ────────────────────────────────────────────────────────────

const HOW = [
  { id: 'light', name: 'Light', says: 'About half as far. The place keeps its own light.' },
  { id: 'normal', name: 'Normal', says: 'Right for most clips.' },
  { id: 'strong', name: 'Strong', says: 'A third further than was measured.' },
]
const DID: Record<EnhanceStepId, string> = { light: 'Brighter', depth: 'Deeper blacks and cleaner whites', cast: 'The colour of the light taken out', grain: 'Grain cleaned: it shows in the exported video', sharp: 'A little crisper', steady: 'Held steady: play it to see' }
/** A change of the picture smaller than this (mean ΔE) is hard to see without a before beside it */
const SMALL = 3

/** Shot by shot: the one at the playhead before and after, and a way through the ones that changed */
function Changed({ seen, read, videoRef, view }: { seen: SeenShot[]; read: LookRead; videoRef: LookPanelProps['videoRef']; view: LookView }) {
  const look = useLookStore(s => s.look), at = usePlayerStore(s => s.currentTimeMs), playing = usePlayerStore(s => s.playing), pic = useShownPic(videoRef, 320)
  const changed = useMemo(() => changedShots(read, seen, ms => lookAt(look ?? NO_LOOK, ms).enhance), [read, seen, look])
  const shows = view.shows(at), ms = view.source(at), i = shows === 'own' ? changed.findIndex(s => ms >= s.shot.a && ms < s.shot.b) : -1, here = changed[i]
  const both = useMemo(() => {
    if (!pic || !here || pic.ms < here.shot.a - 40 || pic.ms >= here.shot.b + 40) return null
    const after = enhanced([pic], look, read)[0]
    return { after, by: after === pic ? 0 : apart(pic, after) }
  }, [pic, here, look, read])
  if (!changed.length) return null
  const go = (d: 1 | -1) => { const s = stepAlong(changed, at, d); if (s) view.seek(s.at) }
  return (
    <div data-changed={here ? i + 1 : 0} className="flex flex-col gap-2 text-[12.5px] leading-snug" style={{ color: 'var(--ed-text)' }}>
      {here ? (
        <>
          <p role="status">{changed.length > 1 ? `Changed shot ${i + 1} of ${changed.length}, at ${msToLabel(here.at)}. ` : ''}{here.steps.map(s => DID[s]).join('. ')}.{both && here.shows && both.by > 0 && both.by < SMALL ? ' It is a small change.' : ''}</p>
          {both && both.by > 0 && <div className="grid grid-cols-2 gap-2"><Picture pic={pic!} name="Before" /><Picture pic={both.after} name="After" /></div>}
        </>
      ) : !playing && <p role="status">{shows === 'own' ? 'The shot on screen needed nothing, so it looks the same.' : 'What is on screen here was added to the clip. Only the clip’s own video is enhanced.'}</p>}
      {(changed.length > 1 || !here) && (
        <div className="grid grid-cols-2 gap-1.5">
          {here ? <><button type="button" className={small} style={plain} onClick={() => go(-1)}>Shot before</button><button type="button" className={small} style={plain} onClick={() => go(1)}>Next shot</button></>
            : <button type="button" className={`${small} col-span-2`} style={plain} onClick={() => go(1)}>Show a changed shot</button>}
        </div>
      )}
      <Before /><NoPreview />
    </div>
  )
}

export function EnhanceVideoPanel({ clipId, range, part, videoRef, view }: LookPanelProps) {
  const look = useLookStore(s => s.look), read = useLookStore(s => s.read), checking = useLookStore(s => s.checking), failed = useLookStore(s => s.failed)
  const [whole, setWhole] = useState(true)
  const [said, setSaid] = useState<string[]>()
  const at = !whole && part ? part : null
  const [from, to] = at ? [at.a, at.b] : range
  const now = at ? lookAt(look ?? NO_LOOK, (from + to) / 2).enhance : look?.enhance ?? null
  // (a second of the video more than was measured: the clip was made longer since)
  const covers = !!read && read.start_ms <= range[0] + 1000 && read.end_ms >= Math.min(range[1], range[0] + 6 * 60_000) - 1000
  const measure = () => void checkFootage(clipId, range)
  // (opened: measured right away, once. It goes on when another tool is opened: it lives in the store, not here)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (!covers && !checking && !failed) measure() }, [covers])
  // (only the shots that can be seen in the clip as edited: a shot that was cut out is neither counted nor pointed at)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const seen = useMemo(() => (covers ? seenShots(read!, from, to, view.place) : []), [covers, read, from, to, view.place])
  const mine = useMemo(() => (covers ? { ...read!, shots: seen.map(s => s.shot) } : null), [covers, read, seen])
  const steps = useMemo(() => mine && enhanceSteps(mine, from, to).map(s => {
    const first = s.suggested && seen.length > 1 ? whichNeed(mine, seen, s.id)[0] : null
    return first ? { ...s, why: `${s.why} First at ${msToLabel(first.at)}.` } : s
  }), [mine, seen, from, to])
  const trail = look?.trail?.enhance

  return (
    <>
      {part && <div className="px-4 pt-4"><Where whole={whole} onPick={w => { setWhole(w); setSaid(undefined) }} /></div>}
      <EnhancePanel key={at ? `${at.a}-${at.b}` : 'all'} id={`video:${clipId}`} action={at ? 'Enhance this part' : 'Enhance video'} steps={steps}
        measuring="Looking at each shot. A minute of video takes about half a minute; you can go on editing." measureError={failed} onMeasure={measure}
        where={mine && whereNeeded(mine, seen)}
        nothing={mine && !seen.length ? 'Added footage covers all of this clip’s own video, and only its own video is enhanced.' : `${at ? 'This part' : 'This clip'} already looks good. Nothing needs to be changed.`}
        strengths={HOW} suggestedStrength="normal" risk="It can change the feel of the picture." now={now} price={ENHANCE_VIDEO_CREDITS}
        busy={false} working={null} onStop={() => {}} error={null} made={c => !!trail?.made.some(m => sameChoice(m.all, c))}
        onApply={c => {
          const e = enhanceWith(mine!, from, to, c.steps, c.strength), names = steps!.filter(s => c.steps.includes(s.id)).map(s => s.name).join(', ')
          makeEnhance(at, e, `${names}${c.strength === 'normal' ? '' : ` (${HOW.find(s => s.id === c.strength)?.name.toLowerCase()})`}${at ? ', one part' : ''}`)
          const did = e ? whatWasDone(mine!, e, from, to) : '', changed = e ? changedShots(mine!, seen, () => e) : []
          setSaid(did ? [did, ...(changed.some(s => s.shows) ? [] : ['It shows in the exported video. The preview looks the same.'])] : ['There was nothing here for it to change.'])
          // (to where it shows most; never while it plays)
          if (changed.length && !usePlayerStore.getState().playing) view.seek(changed.reduce((x, y) => (y.size > x.size ? y : x)).at)
        }}
        trail={{ at: trail?.at ?? 0, names: trail?.made.map(m => m.name) ?? [] }} onGo={n => { setLook(goTo(useLookStore.getState().look, 'enhance', n)); setSaid(undefined) }}
        original="Back to the original picture" said={said}>
        {mine && <Changed seen={seen} read={mine} videoRef={videoRef} view={view} />}
      </EnhancePanel>
    </>
  )
}

// ── Colour ───────────────────────────────────────────────────────────────────

const FINE_NAMES: Record<keyof Fine, string> = { exposure: 'Exposure', contrast: 'Contrast', warmth: 'Warmth', tint: 'Tint', saturation: 'Saturation', highlights: 'Highlights', shadows: 'Shadows', fade: 'Fade' }
const COPIED = 'shortcut:copied-colour'

function Slider({ label, value, min, onChange }: { label: string; value: number; min: number; onChange: (v: number) => void }) {
  return (
    <label className="flex flex-col gap-0.5 text-xs" style={{ color: 'var(--ed-text)' }}>
      <span className="flex justify-between"><span>{label}</span><span className="tabular-nums" style={{ color: muted }}>{value > 0 && min < 0 ? `+${value}` : value}</span></span>
      <input type="range" min={min} max={100} value={value} onChange={e => onChange(Number(e.target.value))} onDoubleClick={() => onChange(min < 0 ? 0 : label === 'Strength' ? 100 : 0)} className="w-full h-6 accent-[#c8ff00]" />
    </label>
  )
}
/** The picture with a look on it, small */
function Thumb({ pic, look }: { pic: Pic | null; look: string | null }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current
    if (!c || !pic) return
    c.width = pic.w; c.height = pic.h
    const d = look ? recolour(pic.data, gradeTable({ look, strength: 100 }, 17), 17) : pic.data
    c.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(d), pic.w, pic.h), 0, 0)
  }, [pic, look])
  return <canvas ref={ref} aria-hidden="true" className="w-full block" style={{ aspectRatio: '4 / 3', objectFit: 'cover', background: 'rgb(var(--ed-fg) / 0.08)' }} />
}

const box = { background: 'rgb(var(--ed-fg) / 0.04)', boxShadow: 'inset 0 0 0 1px rgb(var(--ed-fg) / 0.08)' }
const HEAD = 'text-[13px] font-semibold'
const small = 'min-h-9 px-2.5 rounded-lg text-[12.5px] font-semibold transition-colors disabled:opacity-40'

// (in the order and with the rules of EnhancePanel: a look is one of many and is picked by its picture, which its list of ticks cannot show)
export function ColourPanel({ clipId, range, part, videoUrl, videoRef, view }: LookPanelProps) {
  const look = useLookStore(s => s.look)
  const { confirm, dialog } = useConfirm()
  const [whole, setWhole] = useState(true)
  const graphic = usePlayerStore(s => view.shows(s.currentTimeMs) === 'graphic')
  const [fineOpen, setFineOpen] = useState(false)
  const [ideas, setIdeas] = useState<{ look: string; why: string }[] | 'failed' | null>(null)
  const [matching, setMatching] = useState(false)
  const [note, setNote] = useState<{ bad: boolean; text: string } | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const at = !whole && part ? part : null
  const [from, to] = at ? [at.a, at.b] : range
  const g = at ? lookAt(look ?? NO_LOOK, (from + to) / 2).grade : look?.grade ?? null
  const fine = { ...NO_FINE, ...g?.fine }
  const change = (c: Partial<Grade>, name: string, sliding = false) => makeGrade(at, { look: null, strength: 100, ...g, ...c }, at ? `${name}, one part` : name, sliding)
  // The looks on the picture at the playhead, as enhanced
  const enhanceOn = JSON.stringify(look?.enhance ?? null)
  const raw = useShownPic(videoRef)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const pic = useMemo(() => raw && enhanced([raw], useLookStore.getState().look, useLookStore.getState().read)[0], [raw, enhanceOn])

  /** The footage's own colours here: a few moments of it, as enhanced */
  async function own() {
    const pics = await picsOf(videoUrl, () => [0.1, 0.3, 0.5, 0.7, 0.9].map(k => (from + (to - from) * k) / 1000))
    return measureColours(enhanced(pics, useLookStore.getState().look, useLookStore.getState().read))
  }
  const CANT = 'The colours of this video could not be read just now. Try again in a moment.'
  const [again, setAgain] = useState(0)
  useEffect(() => {
    let here = true
    setIdeas(null)
    own().then(m => { if (here) setIdeas(m ? suggestLooks(m) : 'failed') }, () => { if (here) setIdeas('failed') })
    return () => { here = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoUrl, from, to, enhanceOn, again])
  const suggested = Array.isArray(ideas) ? ideas : []
  const close = useMemo(() => (pic && Array.isArray(ideas) ? almostSame(pic, ideas.map(i => i.look)) : null), [pic, ideas])

  async function match(get: () => Promise<{ tone: Tone | null; name: string }>) {
    setMatching(true); setNote(null)
    try {
      const [ref, m] = await Promise.all([get(), own()])
      if (!ref.tone) setNote({ bad: true, text: 'That file could not be read. Pick a photo (JPG, PNG) or an MP4 video.' })
      else if (!m) setNote({ bad: true, text: CANT })
      else { change({ match: { from: { mean: m.mean, spread: m.spread }, to: { mean: ref.tone.mean, spread: ref.tone.spread }, name: ref.name } }, `The colour of ${ref.name}`); setNote({ bad: false, text: `Took the colour of ${ref.name}.` }) }
    } catch { setNote({ bad: true, text: CANT }) } finally { setMatching(false) }
  }
  const [copied, setCopied] = useState<{ tone: Tone } | null>(null)
  useEffect(() => { try { setCopied(JSON.parse(localStorage.getItem(COPIED) ?? 'null')) } catch { /* nothing copied */ } }, [])
  function copy() {
    const m = pic && measureColours([pic])
    if (!m) { setNote({ bad: true, text: CANT }); return }
    // (what is on screen: this clip's own grade is on it)
    const shown = g ? measureColours([{ data: recolour(pic!.data, gradeTable(g, 17), 17) }]) ?? m : m
    const c = { tone: { mean: shown.mean, spread: shown.spread } }
    try { localStorage.setItem(COPIED, JSON.stringify(c)) } catch { /* private mode: for this visit */ }
    setCopied(c); setNote({ bad: false, text: 'Copied. Open another clip and press “Match the copied colour”.' })
  }

  const pick = (id: string | null) => {
    const name = lookOf(id)?.name ?? 'No look', yes = () => change({ look: id, strength: g?.look ? g.strength : 100 }, name)
    // (asked once a clip, not once a look: all of them are there to be tried)
    const q = id && ideas !== 'failed' ? askBeforeStep(`colour:${clipId}`, { id: 'look', name, says: '', suggested: suggested.some(i => i.look === id), why: null }) : null
    if (!q) { yes(); return }
    confirm({ title: `${name} isn’t suggested for this clip`, body: 'It can change the feel of the picture. You can step back at any time.', tone: 'warning', fit: true, confirmLabel: 'Do it anyway', cancelLabel: 'Keep the suggested' }, () => { agree(`colour:${clipId}`, 'look'); yes() })
  }
  const card = (id: string | null, name: string, about: string, why?: string) => {
    const picked = (g?.look ?? null) === id
    return (
      <button key={id ?? 'none'} type="button" role="radio" aria-checked={picked} title={about} onClick={() => pick(id)}
        className="rounded-lg overflow-hidden text-left transition-shadow flex flex-col" style={{ boxShadow: picked ? '0 0 0 2px #c8ff00' : 'inset 0 0 0 1px rgb(var(--ed-fg) / 0.1)', background: 'rgb(var(--ed-fg) / 0.04)' }}>
        <Thumb pic={pic} look={id} />
        <span className="block px-1.5 py-1 text-[11.5px] font-semibold" style={{ color: 'var(--ed-text)' }}>{name}{why && <span className="block pt-0.5 font-normal leading-snug" style={{ color: muted }}>{why}</span>}</span>
      </button>
    )
  }
  const trail = look?.trail?.grade, names = trail?.made.map(m => m.name) ?? [], v = trail?.at ?? 0
  const go = (n: number) => { setLook(goTo(useLookStore.getState().look, 'grade', n)); setNote(null) }

  return (
    <div className="flex flex-col gap-4 p-4 min-h-0">
      {/* (on the page: inside a long panel it would open out of sight) */}
      {dialog && createPortal(dialog, document.body)}
      {part && <Where whole={whole} onPick={setWhole} />}
      <section aria-label="Suggested for this clip" className="flex flex-col gap-2.5 p-3 rounded-xl" style={box}>
        <h3 className={HEAD} style={{ color: 'var(--ed-text)' }}>Suggested for this clip</h3>
        {ideas === null ? <p role="status" className="flex items-center gap-2 text-xs" style={{ color: muted }}><Spinner size={14} /> Looking at the colours…</p>
          : ideas === 'failed' ? (
            <>
              <p role="alert" className="text-xs" style={{ color: '#f87171' }}>{CANT}</p>
              <button type="button" onClick={() => setAgain(n => n + 1)} className={small} style={plain}>Try again</button>
            </>
          ) : (
            <>
              <div role="radiogroup" aria-label="Suggested looks" className="grid grid-cols-2 gap-2">{suggested.map(i => card(i.look, lookOf(i.look)!.name, lookOf(i.look)!.about, i.why))}</div>
              {close && <p className="text-xs leading-snug" style={{ color: 'var(--ed-text)' }}>{lookOf(close[0])!.name} and {lookOf(close[1])!.name} come out almost the same on this clip. Pick the one you like.</p>}
            </>
          )}
        {COLOUR_CREDITS > 0 && <p className="text-xs" style={{ color: muted }}>{COLOUR_CREDITS} credit{COLOUR_CREDITS === 1 ? '' : 's'}. Credits aren’t returned if you undo.</p>}
      </section>
      {g?.look && <Slider label="Strength" min={0} value={g.strength} onChange={strength => change({ strength: Math.max(1, strength) }, 'Strength', true)} />}
      <NoPreview />
      {g && graphic && <p role="status" className="text-xs leading-snug" style={{ color: 'var(--ed-text)' }}>What is on screen here is a graphic, and graphics keep their own colours. The rest of the clip has the look.</p>}

      {names.length > 0 && (
        <section aria-label="Your changes" className="flex flex-col gap-2.5 p-3 rounded-xl" style={box}>
          <h3 className={HEAD} style={{ color: 'var(--ed-text)' }}>Your changes</h3>
          <p role="status" className="text-xs leading-snug" style={{ color: muted }}>{v ? `Change ${v} of ${names.length}: ${names[v - 1]}` : `The original, before ${names.length === 1 ? 'your change' : `your ${names.length} changes`}`}</p>
          {g && <Before />}
          <div className="grid grid-cols-2 gap-1.5">
            <button type="button" disabled={v === 0} onClick={() => go(v - 1)} className={small} style={plain}>Step back</button>
            <button type="button" disabled={v === names.length} onClick={() => go(v + 1)} className={small} style={plain}>Step forward</button>
          </div>
          <button type="button" disabled={v === 0} onClick={() => go(0)} className={small} style={plain}>Back to the original colours</button>
        </section>
      )}

      <section aria-label="Everything you can do" className="flex flex-col gap-3">
        <h3 className={HEAD} style={{ color: 'var(--ed-text)' }}>Everything you can do</h3>
        <div role="radiogroup" aria-label="Every look" className="grid grid-cols-3 gap-2">
          {card(null, 'Original', 'As filmed')}
          {LOOKS.map(l => card(l.id, l.name, l.about))}
        </div>
        <button type="button" aria-expanded={fineOpen} onClick={() => setFineOpen(o => !o)} className={BIG} style={plain}>Fine-tune {fineOpen ? '−' : '+'}</button>
        {fineOpen && <div className="flex flex-col gap-2">{FINE_KEYS.map(k => <Slider key={k} label={FINE_NAMES[k]} min={k === 'fade' ? 0 : -100} value={fine[k]} onChange={n => change({ fine: { ...fine, [k]: n } }, FINE_NAMES[k], true)} />)}</div>}

        <div className="flex flex-col gap-1.5">
          <p className="text-xs font-semibold" style={{ color: 'var(--ed-text)' }}>Match a colour</p>
          <p className="text-xs leading-relaxed" style={{ color: muted }}>Take the colour of a picture or video you like, or of another clip.</p>
          <input ref={file} type="file" accept="image/*,video/*" className="hidden" aria-label="Picture or video to match"
            onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void match(async () => ({ tone: measureColours(await picsOfFile(f)), name: f.name })) }} />
          <div className="flex flex-wrap gap-1.5">
            <button type="button" className={small} style={plain} disabled={matching} onClick={() => file.current?.click()}>{matching ? 'Matching…' : 'Pick a picture or video'}</button>
            <button type="button" className={small} style={plain} disabled={matching || !pic} onClick={copy}>Copy this clip&rsquo;s colour</button>
            {copied && <button type="button" className={small} style={plain} disabled={matching} onClick={() => void match(async () => ({ tone: copied.tone, name: 'the copied clip' }))}>Match the copied colour</button>}
            {g?.match && <button type="button" className={small} style={plain} onClick={() => { change({ match: null }, 'No matching'); setNote(null) }}>Stop matching</button>}
          </div>
        </div>
        {note && <p role={note.bad ? 'alert' : 'status'} className="text-xs leading-relaxed" style={{ color: note.bad ? '#f87171' : 'var(--ed-accent-text)' }}>{note.text}</p>}
      </section>
    </div>
  )
}
