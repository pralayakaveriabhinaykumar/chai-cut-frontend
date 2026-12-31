'use client'

import { Spinner } from '@/components/ui/spinner'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  FINE_KEYS, gradeTable, lookAt, LOOKS, measureColours, NO_FINE, suggestLooks, whatWasDone,
  type EnhanceChoice, type Fine, type Grade, type Strength, type Tone,
} from '@/lib/shared/look'
import { canDrawLooks } from '@/modules/look/draw'
import { enhanced, picOf, picsOf, picsOfFile, recolour, type Pic } from '@/modules/look/sample'
import { changeLook, checkFootage, FIRST_ENHANCE, setLook, useLookStore } from '@/modules/look/store'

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
  onUndo: () => void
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
const NoPreview = () => (canDrawLooks() ? null : <p role="status" className="text-[11.5px] leading-relaxed" style={{ color: '#fbbf24' }}>This browser can&rsquo;t show it on the preview. It will be in the exported video.</p>)

// ── Enhance video ────────────────────────────────────────────────────────────

export function EnhancePanel({ clipId, range, part, onUndo }: LookPanelProps) {
  const look = useLookStore(s => s.look), read = useLookStore(s => s.read)
  const [whole, setWhole] = useState(true)
  const working = useLookStore(s => s.checking), error = useLookStore(s => s.failed)

  const at = !whole && part ? part : null
  const [from, to] = at ? [at.a, at.b] : range
  const on = at ? lookAt(look ?? { enhance: null, grade: null, parts: [] }, (from + to) / 2).enhance : look?.enhance ?? null
  // (a second of the video more than was measured: the clip was made longer since)
  const covers = !!read && read.start_ms <= range[0] + 1000 && read.end_ms >= Math.min(range[1], range[0] + 6 * 60_000) - 1000
  const choose = (enhance: EnhanceChoice | null) => setLook(changeLook(useLookStore.getState().look, at, { enhance }))
  const shaky = read ? read.shots.filter(s => s.steady && s.b > from && s.a < to) : []
  const said = read ? whatWasDone(read, on ?? { strength: 'normal', steady: true }, from, to) : ''
  // (the check goes on when another tool is opened: it lives in the store, not here)
  const enhance = () => { if (covers) { if (whatWasDone(read!, FIRST_ENHANCE, from, to)) choose(FIRST_ENHANCE) } else void checkFootage(clipId, range, at) }

  return (
    <div className="flex flex-col gap-3 p-4 min-h-0">
      <p className="text-xs leading-relaxed" style={{ color: muted }}>
        Checks every shot and puts right only what is wrong: too dark or washed out, a colour cast, grain, softness, shake. Faces stay as they are.
      </p>
      {part && <Where whole={whole} onPick={setWhole} />}
      {(!on || !covers) && (
        <button type="button" onClick={enhance} disabled={working} className={BIG} style={main}>
          {working && <Spinner />}{working ? 'Checking the video…' : on ? 'The clip is longer now: check it again' : at ? 'Enhance this part' : 'Enhance video'}
        </button>
      )}
      {working && <p role="status" className="-mt-1 text-[11.5px] leading-relaxed" style={{ color: 'var(--ed-accent-text)' }}>Looking at each shot. A minute of video takes about half a minute; you can keep editing.</p>}
      {error && <p role="alert" className="-mt-1 text-[11.5px]" style={{ color: '#f87171' }}>{error}</p>}

      {covers && !working && (said ? on && (
        <>
          <p role="status" className="text-[13px] leading-relaxed" style={{ color: 'var(--ed-text)' }}>{said}</p>
          {read!.kinds.some(k => k.noise > 0) && <p className="-mt-1 text-[11px]" style={{ color: muted }}>The cleaner grain shows in the exported video.</p>}
          <Choice<Strength> label="How strong" value={on.strength} onPick={strength => choose({ ...on, strength })} options={[{ id: 'light', name: 'Light' }, { id: 'normal', name: 'Normal' }, { id: 'strong', name: 'Strong' }]} />
          {shaky.length > 0 && (
            <label className="flex items-start gap-2.5 min-h-10 text-xs leading-relaxed cursor-pointer" style={{ color: 'var(--ed-text)' }}>
              <input type="checkbox" checked={on.steady} onChange={e => choose({ ...on, steady: e.target.checked })} className="mt-0.5 w-4 h-4 accent-[#c8ff00]" />
              <span>Hold shaky shots still
                <span className="block" style={{ color: muted }}>{shaky.length} shot{shaky.length > 1 ? 's' : ''}. It cuts up to {Math.max(1, Math.round(Math.max(...shaky.map(s => (1 - 1 / s.steady!.zoom) * 50))))}% off each edge.</span>
              </span>
            </label>
          )}
          <NoPreview />
          <Before />
          <button type="button" onClick={() => choose(null)} className={BIG} style={plain}>Remove</button>
        </>
      ) : (
        <p role="status" className="text-[13px] leading-relaxed" style={{ color: 'var(--ed-text)' }}>{at ? 'This part' : 'This clip'} already looks good. Nothing was changed.</p>
      ))}
      {on && <button type="button" onClick={onUndo} className="self-start text-xs font-semibold hover:underline min-h-8" style={{ color: 'var(--ed-accent-text)' }}>Undo</button>}
    </div>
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

export function ColourPanel({ range, part, videoUrl, videoRef, onUndo }: LookPanelProps) {
  const look = useLookStore(s => s.look)
  const [whole, setWhole] = useState(true)
  const [pic, setPic] = useState<Pic | null>(null)
  const [fineOpen, setFineOpen] = useState(false)
  const [ideas, setIdeas] = useState<{ look: string; why: string }[] | null>(null)
  const [busy, setBusy] = useState<'ideas' | 'match' | null>(null)
  const [note, setNote] = useState<{ bad: boolean; text: string } | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const at = !whole && part ? part : null
  const [from, to] = at ? [at.a, at.b] : range
  const g = at ? lookAt(look ?? { enhance: null, grade: null, parts: [] }, (from + to) / 2).grade : look?.grade ?? null
  const fine = { ...NO_FINE, ...g?.fine }
  const change = (c: Partial<Grade> | null) => setLook(changeLook(useLookStore.getState().look, at, { grade: c && { look: null, strength: 100, ...g, ...c } }))
  // The looks on the picture at the playhead, as enhanced
  const enhanceOn = JSON.stringify(look?.enhance ?? null)
  useEffect(() => {
    const take = () => { const p = picOf(videoRef.current); if (p) setPic(enhanced([p], useLookStore.getState().look, useLookStore.getState().read)[0]); return !!p }
    const v = videoRef.current
    const t = take() ? null : setInterval(() => { if (take()) clearInterval(t!) }, 500)
    const seeked = () => { if (v?.paused) take() }
    v?.addEventListener('seeked', seeked)
    return () => { if (t) clearInterval(t); v?.removeEventListener('seeked', seeked) }
  }, [videoRef, enhanceOn])

  /** The footage's own colours here: a few moments of it, as enhanced */
  async function own() {
    const pics = await picsOf(videoUrl, () => [0.1, 0.3, 0.5, 0.7, 0.9].map(k => (from + (to - from) * k) / 1000))
    return measureColours(enhanced(pics, useLookStore.getState().look, useLookStore.getState().read))
  }
  const CANT = 'The colours of this video could not be read just now. Try again in a moment.'
  async function suggest() {
    setBusy('ideas'); setNote(null)
    try { const m = await own(); if (m) setIdeas(suggestLooks(m)); else setNote({ bad: true, text: CANT }) } catch { setNote({ bad: true, text: CANT }) } finally { setBusy(null) }
  }
  async function match(get: () => Promise<{ tone: Tone | null; name: string }>) {
    setBusy('match'); setNote(null)
    try {
      const [ref, m] = await Promise.all([get(), own()])
      if (!ref.tone) setNote({ bad: true, text: 'That file could not be read. Pick a photo (JPG, PNG) or an MP4 video.' })
      else if (!m) setNote({ bad: true, text: CANT })
      else { change({ match: { from: { mean: m.mean, spread: m.spread }, to: { mean: ref.tone.mean, spread: ref.tone.spread }, name: ref.name } }); setNote({ bad: false, text: `Took the colour of ${ref.name}.` }) }
    } catch { setNote({ bad: true, text: CANT }) } finally { setBusy(null) }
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
  const rows = useMemo(() => [{ id: null as string | null, name: 'Original', about: 'As filmed' }, ...LOOKS], [])
  const small = 'min-h-9 px-2.5 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50'

  return (
    <div className="flex flex-col gap-3 p-4 min-h-0">
      {part && <Where whole={whole} onPick={setWhole} />}
      <div role="radiogroup" aria-label="Look" className="grid grid-cols-3 gap-2">
        {rows.map(l => {
          const picked = (g?.look ?? null) === l.id
          return (
            <button key={l.id ?? 'none'} type="button" role="radio" aria-checked={picked} title={l.about} onClick={() => change({ look: l.id, strength: g?.look ? g.strength : 100 })}
              className="rounded-lg overflow-hidden text-left transition-shadow" style={{ boxShadow: picked ? '0 0 0 2px #c8ff00' : 'inset 0 0 0 1px rgb(var(--ed-fg) / 0.1)', background: 'rgb(var(--ed-fg) / 0.04)' }}>
              <Thumb pic={pic} look={l.id} />
              <span className="block px-1.5 py-1 text-[11px] font-semibold truncate" style={{ color: 'var(--ed-text)' }}>{l.name}</span>
            </button>
          )
        })}
      </div>
      {g?.look && <Slider label="Strength" min={0} value={g.strength} onChange={strength => change({ strength: Math.max(1, strength) })} />}
      <NoPreview />
      {g && <Before />}

      <button type="button" onClick={suggest} disabled={!!busy} className={BIG} style={plain}>{busy === 'ideas' && <Spinner />}{busy === 'ideas' ? 'Looking at the footage…' : 'Suggest a look'}</button>
      {ideas && (
        <ul className="flex flex-col gap-1.5" aria-label="Suggested looks">
          {ideas.map(i => (
            <li key={i.look}><button type="button" onClick={() => change({ look: i.look, strength: 100 })} className="w-full text-left px-2.5 py-2 rounded-lg text-xs leading-relaxed" style={plain}>
              <b>{LOOKS.find(l => l.id === i.look)?.name}</b><span className="block" style={{ color: muted }}>{i.why}</span>
            </button></li>
          ))}
        </ul>
      )}

      <button type="button" aria-expanded={fineOpen} onClick={() => setFineOpen(o => !o)} className={BIG} style={plain}>Fine-tune {fineOpen ? '−' : '+'}</button>
      {fineOpen && <div className="flex flex-col gap-2">{FINE_KEYS.map(k => <Slider key={k} label={FINE_NAMES[k]} min={k === 'fade' ? 0 : -100} value={fine[k]} onChange={v => change({ fine: { ...fine, [k]: v } })} />)}</div>}

      <div className="flex flex-col gap-1.5">
        <p className="text-xs font-semibold" style={{ color: 'var(--ed-text)' }}>Match a colour</p>
        <p className="text-[11px] leading-relaxed" style={{ color: muted }}>Take the colour of a picture or video you like, or of another clip.</p>
        <input ref={file} type="file" accept="image/*,video/*" className="hidden" aria-label="Picture or video to match"
          onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void match(async () => ({ tone: measureColours(await picsOfFile(f)), name: f.name })) }} />
        <div className="flex flex-wrap gap-1.5">
          <button type="button" className={small} style={plain} disabled={!!busy} onClick={() => file.current?.click()}>{busy === 'match' ? 'Matching…' : 'Pick a picture or video'}</button>
          <button type="button" className={small} style={plain} disabled={!!busy || !pic} onClick={copy}>Copy this clip&rsquo;s colour</button>
          {copied && <button type="button" className={small} style={plain} disabled={!!busy} onClick={() => void match(async () => ({ tone: copied.tone, name: 'the copied clip' }))}>Match the copied colour</button>}
          {g?.match && <button type="button" className={small} style={plain} onClick={() => { change({ match: null }); setNote(null) }}>Stop matching</button>}
        </div>
      </div>
      {note && <p role={note.bad ? 'alert' : 'status'} className="text-[11.5px] leading-relaxed" style={{ color: note.bad ? '#f87171' : 'var(--ed-accent-text)' }}>{note.text}</p>}
      <div className="flex gap-3">
        <button type="button" onClick={onUndo} className="text-xs font-semibold hover:underline min-h-8" style={{ color: 'var(--ed-accent-text)' }}>Undo</button>
        {g && <button type="button" onClick={() => { change(null); setNote(null) }} className="text-xs font-semibold hover:underline min-h-8" style={{ color: muted }}>Remove all colour</button>}
      </div>
    </div>
  )
}
