'use client'

import { useRef, useState } from 'react'
import type { BrollAlt } from '@chai-cut/shared'
import { isAiAlt, licenceLink, creditsToCopy, type AiBrollInfo } from '@/lib/aiBrolls'

/**
 * The editor's AI B-rolls tool (user, 2026-12-14: "make an section naming ai brolls … a button get
 * brolls … what make my clips make will be shown … and show them in editing panel like media insertion").
 *   • Get B-rolls: Make my clips' B-roll picking on this clip, as suggestions — each with the words it
 *     was picked for (user: "for words it picked so that i can understand why"), its searches and every
 *     candidate; Add puts the chosen one in full screen. Moments where nothing fit are listed too.
 *   • In this clip: the AI B-rolls the clip has (from Make my clips or added here), each with its
 *     words, a jump to it, Swap (the other candidates) and Remove.
 *   • Agentic B-roll (2026-12-28): each shot also shows where it came from (AI picture / stock / real photo),
 *     what it shows and the feeling, why it was chosen (the options imagined), and Find stock, Make again
 *     (with a note), Use my own (a photo) and Remove with a reason — each logged, to teach the planner.
 */

export interface AiBrollSuggestion {
  /** Where the pick's subject is (0 left … 1 right): its vertical slice goes there */
  focus_x?: number | null
  start_ms: number; end_ms: number
  said: string
  queries: string[]
  photo?: string
  alts: BrollAlt[]
  /** The AI's pick; null: none fits */
  at: number | null
}
/** An AI B-roll in the clip: its id (B-roll part or photo), when it shows now, and what was picked and why */
export interface AiBrollInClip {
  id: string; start_ms: number; end_ms: number; hidden?: boolean; info: AiBrollInfo
  /** B-roll v2 task 9.4 (NEXT_PUBLIC_BROLL_SHARED): its size as laid now, and whether a half screen can go there (one person under it) */
  size?: 'full' | 'half' | null; canHalf?: boolean
}

const label = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
const quote = (t: string) => `“${t}”`
const muted = { color: 'rgb(var(--ed-fg) / 0.5)' }

/** Where the candidates came from, as the libraries ask to be named */
function sourceLine(alts: BrollAlt[]) {
  const providers = [...new Set(alts.filter(a => a.kind !== 'photo').map(a => a.provider))].map(p => (p === 'pexels' ? 'Pexels' : p === 'coverr' ? 'Coverr' : 'Pixabay'))
  const photos = alts.some(a => a.kind === 'photo')
  return [providers.length ? `Videos from ${providers.join(' and ')}` : '', photos ? `${providers.length ? 'photos' : 'Photos'} from Wikimedia Commons (credit in the post caption)` : ''].filter(Boolean).join(' · ')
}

/** A candidate's picture: a video plays its small preview while the pointer is on it */
function Thumb({ a, size = 48, picked, onClick, disabled }: { a: BrollAlt; size?: number; picked?: boolean; onClick?: () => void; disabled?: boolean }) {
  const [hover, setHover] = useState(false)
  // (an AI picture made for the clip: no library picture to show — a tile, its description on hover)
  const body = isAiAlt(a) ? (
    <span className="w-full h-full flex items-center justify-center text-[11px] font-bold" style={{ background: 'linear-gradient(135deg, #3a2a5c, #1f3a5c)', color: '#e9e3ff' }}>AI</span>
  ) : (
    <>
      {hover && a.kind !== 'photo' && a.preview
        ? <video src={a.preview} muted autoPlay loop playsInline className="w-full h-full object-cover" />
        : <img src={a.thumb} alt="" loading="lazy" referrerPolicy="no-referrer" className="w-full h-full object-cover" />}
      <span className="absolute left-0.5 bottom-0.5 px-0.5 rounded text-[8px] font-semibold text-white" style={{ background: 'rgba(0,0,0,0.6)' }}>
        {a.kind === 'photo' ? 'Photo' : 'Video'}
      </span>
    </>
  )
  const style = { width: size, height: size, boxShadow: picked ? '0 0 0 2px var(--ed-accent, #C8FF00)' : 'inset 0 0 0 1px rgb(var(--ed-fg) / 0.12)' }
  const title = isAiAlt(a) ? `AI picture: ${a.title}` : `${a.kind === 'photo' ? 'Photo: ' : 'Video: '}${a.title}${a.credit ? ` (${a.credit})` : ''}`
  return onClick
    ? (
      <button type="button" onClick={onClick} disabled={disabled} aria-pressed={!!picked} title={title}
        onPointerEnter={() => setHover(true)} onPointerLeave={() => setHover(false)}
        className="relative shrink-0 rounded-md overflow-hidden disabled:opacity-60" style={style}>{body}</button>
    )
    : (
      <span title={title} onPointerEnter={() => setHover(true)} onPointerLeave={() => setHover(false)}
        className="relative shrink-0 rounded-md overflow-hidden block" style={style}>{body}</span>
    )
}

/** The candidates in a row: one picked */
function Options({ alts, at, onPick, disabled }: { alts: BrollAlt[]; at: number; onPick: (i: number) => void; disabled?: boolean }) {
  return (
    <div className="flex gap-1 overflow-x-auto pb-0.5" role="group" aria-label="Stock videos and photos the AI found for this moment">
      {alts.map((a, i) => <Thumb key={a.ref} a={a} size={42} picked={i === at} disabled={disabled} onClick={() => onPick(i)} />)}
    </div>
  )
}

/** Why: what the speaker says there, and what the AI searched for */
function Why({ said, queries, photo }: { said: string; queries: string[]; photo?: string }) {
  return (
    <div className="flex flex-col gap-0.5 min-w-0">
      <span className="text-[11.5px] leading-snug text-[var(--ed-text)] line-clamp-3" title={said}>
        <b className="font-semibold" style={{ color: 'var(--ed-accent-text)' }}>Why: </b>{quote(said)}
      </span>
      <span className="text-[10.5px] truncate" style={muted} title={[...queries, ...(photo ? [`photo: ${photo}`] : [])].join(' / ')}>
        Searched: {queries.join(' / ')}{photo ? ` · photo of ${quote(photo)}` : ''}
      </span>
    </div>
  )
}

/**
 * How much B-roll (user, 2026-12-14: "a progress bar type … the higher the bar the higher the usage …
 * 5 levels"): brollPick.ts LEVELS — 1 Minimal … 5 Max, 3 as Make my clips
 */
export const BROLL_LEVEL_NAMES = ['Minimal', 'Light', 'Balanced', 'Rich', 'Max'] as const
const LEVEL_NOTES = [
  'At most 1 B-roll: only the clearest moment, and only a near-perfect match',
  'Up to 2 B-rolls, clear matches only',
  'Every clear moment, each checked before it goes in; you stay on screen at least 60% — as Make my clips',
  'More moments, closer together: a picture of the general idea is fine; you stay on screen at least half',
  'Every moment a picture can show; you stay on screen at least 40%',
]

/** The 5-step slider: blue up to the knob, a dot at each step (drag, click a step, or the arrow keys) */
function LevelSlider({ value, onChange, disabled }: { value: number; onChange: (v: number) => void; disabled?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const dragging = useRef(false)
  const W = 196, H = 34, K = 28, P = 3
  const span = W - 2 * P - K
  const cx = (lvl: number) => P + K / 2 + ((lvl - 1) * span) / 4
  const at = (clientX: number) => {
    const r = ref.current?.getBoundingClientRect()
    if (!r) return value
    return Math.max(1, Math.min(5, Math.round(((clientX - r.left - P - K / 2) / span) * 4) + 1))
  }
  const set = (v: number) => { if (!disabled && v !== value) onChange(v) }
  return (
    <div ref={ref} role="slider" tabIndex={disabled ? -1 : 0} aria-label="How much B-roll" aria-valuemin={1} aria-valuemax={5} aria-valuenow={value}
      aria-valuetext={BROLL_LEVEL_NAMES[value - 1]} aria-disabled={disabled || undefined}
      className="relative shrink-0 select-none outline-none focus-visible:ring-2 focus-visible:ring-[var(--ed-accent,#C8FF00)]"
      style={{ width: W, height: H, borderRadius: H / 2, background: '#3a3a3c', touchAction: 'none', cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.6 : 1 }}
      onPointerDown={e => { if (disabled) return; dragging.current = true; e.currentTarget.setPointerCapture(e.pointerId); set(at(e.clientX)) }}
      onPointerMove={e => { if (dragging.current) set(at(e.clientX)) }}
      onPointerUp={() => { dragging.current = false }} onPointerCancel={() => { dragging.current = false }}
      onKeyDown={e => {
        const k = e.key
        const next = k === 'ArrowRight' || k === 'ArrowUp' ? value + 1 : k === 'ArrowLeft' || k === 'ArrowDown' ? value - 1 : k === 'Home' ? 1 : k === 'End' ? 5 : null
        if (next === null) return
        e.preventDefault(); set(Math.max(1, Math.min(5, next)))
      }}>
      {/* the blue: from the left to just past the knob */}
      <span aria-hidden="true" className="absolute left-0 top-0 bottom-0" style={{ width: cx(value) + K / 2 + P, borderRadius: H / 2, background: '#0078d4', transition: 'width 160ms ease' }} />
      {[1, 2, 3, 4, 5].map(l => (
        <span key={l} aria-hidden="true" className="absolute" style={{ left: cx(l) - 3, top: H / 2 - 3, width: 6, height: 6, borderRadius: 3, background: l <= value ? 'rgba(255,255,255,0.32)' : 'rgba(255,255,255,0.22)' }} />
      ))}
      <span aria-hidden="true" className="absolute" style={{ left: cx(value) - K / 2, top: (H - K) / 2, width: K, height: K, borderRadius: K / 2, background: '#d4d4d6', boxShadow: '0 1px 3px rgba(0,0,0,0.45)', transition: 'left 160ms ease' }} />
    </div>
  )
}

const btn = 'h-7 px-2.5 rounded-md text-[11.5px] font-semibold disabled:opacity-50 transition-colors'
const accent = { background: 'var(--ed-accent, #C8FF00)', color: 'var(--ed-accent-ink, #0b0b0b)' }
const plain = { background: 'rgb(var(--ed-fg) / 0.08)', color: 'var(--ed-text)' }

function SuggestionCard({ s, busy, onAdd, onDismiss, onSeek }: {
  s: AiBrollSuggestion; busy: boolean; onAdd: (alt: number) => void; onDismiss: () => void; onSeek: (ms: number) => void
}) {
  const [at, setAt] = useState(s.at ?? 0)
  const [open, setOpen] = useState(s.at !== null)
  const a = s.alts[at]
  return (
    <li className="rounded-lg p-2 flex flex-col gap-2" style={{ background: 'rgb(var(--ed-fg) / 0.04)', border: '1px solid rgb(var(--ed-fg) / 0.08)' }}>
      <div className="flex gap-2">
        {s.at !== null && a ? <Thumb a={a} size={56} /> : null}
        <div className="flex-1 min-w-0 flex flex-col gap-1">
          <div className="flex items-center gap-1.5">
            <button type="button" onClick={() => onSeek(s.start_ms)} className="text-[11px] font-semibold tabular-nums hover:underline" style={{ color: 'var(--ed-text)' }}
              title="Go to this moment">{label(s.start_ms)}–{label(s.end_ms)}</button>
            {s.at === null && <span className="text-[10.5px] font-semibold" style={{ color: 'rgb(250 204 21)' }}>Nothing fit well</span>}
          </div>
          <Why said={s.said} queries={s.queries} photo={s.photo} />
        </div>
      </div>
      {open
        ? <>
          <Options alts={s.alts} at={at} onPick={setAt} disabled={busy} />
          <span className="text-[10px]" style={{ color: 'rgb(var(--ed-fg) / 0.4)' }}>{sourceLine(s.alts)}</span>
        </>
        : <button type="button" onClick={() => setOpen(true)} className="self-start text-[11px] font-semibold hover:underline" style={muted}>
          See the {s.alts.length} options it looked at
        </button>}
      <div className="flex gap-1.5">
        {open && <button type="button" className={btn} style={accent} disabled={busy} onClick={() => onAdd(at)}
          title="Put it in full screen at this moment">{busy ? 'Adding…' : 'Add'}</button>}
        <button type="button" className={btn} style={plain} disabled={busy} onClick={onDismiss}>Dismiss</button>
      </div>
    </li>
  )
}

/** Why the creator took a shot out (logged with it: what teaches the planner) */
export const REMOVE_REASONS = [
  { key: 'wrong_idea', label: 'Wrong idea' }, { key: 'looks_fake', label: 'Looks fake' },
  { key: 'text_or_defect', label: 'Text or a defect' }, { key: 'not_here', label: 'No B-roll here' },
] as const

/** Where a shot came from, in words */
function sourceName(info: AiBrollInfo) {
  // (its size, when not full screen: the worker's lib/aiBrollPlace.ts)
  const size = info.format === 'half' ? ' · half screen' : info.format === 'attached' ? ' · small, in a corner' : ''
  // (a graphic: a card drawn from what was said — over the speaker, or full screen)
  if (info.source === 'graphic') return info.format === 'pop' ? 'Graphic · over the speaker' : 'Graphic · full screen'
  if (info.source === 'upload') return `Your file${size}`
  if (info.source === 'ai video') return `AI video${size}`
  if (info.source === 'ai picture' || isAiAlt(info.alts[info.at])) return `AI picture${size}`
  if (info.source === 'library photo' || info.alts[info.at]?.kind === 'photo') return `${info.alts[info.at]?.provider === 'wikimedia' ? 'Real photo' : 'Stock photo'}${size}`
  return `Stock video${size}`
}

function InClipRow({ b, busy, busyLabel, onSeek, onSwap, onRemove, onFindStock, onRemake, onOwn, onChat, onResize }: {
  b: AiBrollInClip; busy: boolean; busyLabel?: string | null; onSeek: () => void; onSwap: (alt: number) => void; onRemove: (reason: string | null) => void
  onFindStock?: () => void; onRemake?: (note: string) => void; onOwn?: (file: File) => void
  /** (9.4) one tap full screen ↔ half screen */
  onResize?: (to: 'full' | 'half') => void
  /** Change it by typing: the worker's answer back (null: nothing to say) */
  onChat?: (message: string) => Promise<string | null>
}) {
  const [chat, setChat] = useState('')
  const [chatReply, setChatReply] = useState<string | null>(null)
  const [swapping, setSwapping] = useState(false)
  const [remaking, setRemaking] = useState(false)
  const [note, setNote] = useState('')
  const [removing, setRemoving] = useState(false)
  const [whyOpen, setWhyOpen] = useState(false)
  const own = useRef<HTMLInputElement>(null)
  const a = b.info.alts[b.info.at]
  const i = b.info
  const canRemake = !!onRemake && i.shot_kind !== 'named_place' && i.shot_kind !== 'real_moment' && i.shot_kind !== 'graphic' && !!(i.idea || i.said)
  // (a graphic is changed in the Graphic panel — its words and colours — not swapped for a picture)
  const isGraphic = i.source === 'graphic'
  const findStock = isGraphic ? undefined : onFindStock, ownFile = isGraphic ? undefined : onOwn, chatTo = isGraphic ? undefined : onChat
  // (9.4: a video shot full or half screen — never a graphic, a corner picture or a photo)
  const resizeTo = !onResize || isGraphic || i.kind !== 'video' ? null : b.size === 'half' ? 'full' as const : b.size === 'full' && b.canHalf ? 'half' as const : null
  const sizeWhy = i.size?.why.length ? i.size.why : null
  return (
    <li className="rounded-lg p-2 flex flex-col gap-2" style={{ background: 'rgb(var(--ed-fg) / 0.04)', border: '1px solid rgb(var(--ed-fg) / 0.08)', opacity: b.hidden ? 0.6 : 1 }}>
      <div className="flex gap-2">
        {a && <Thumb a={a} size={56} />}
        <div className="flex-1 min-w-0 flex flex-col gap-1">
          <div className="flex items-center gap-1.5">
            <button type="button" onClick={onSeek} className="text-[11px] font-semibold tabular-nums hover:underline" style={{ color: 'var(--ed-text)' }}
              title="Go to it and select it">{label(b.start_ms)}–{label(b.end_ms)}</button>
            <span className="text-[10.5px]" style={muted}>{sourceName(i)}{b.hidden ? ' · hidden' : ''}</span>
          </div>
          {i.idea && (
            <span className="text-[11.5px] leading-snug text-[var(--ed-text)] line-clamp-2" title={i.idea}>
              <b className="font-semibold" style={{ color: 'var(--ed-accent-text)' }}>Shows: </b>{i.idea}{i.feeling ? <span style={muted}> · {i.feeling}</span> : null}
            </span>
          )}
          {isGraphic
            ? <span className="text-[10.5px] leading-snug" style={muted}>Said: {quote(i.said)} · to change its words or colours, select it and open Graphic</span>
            : <Why said={i.said} queries={i.queries} photo={i.photo} />}
          {a?.credit && (
            <span className="text-[10px] truncate" style={{ color: 'rgb(var(--ed-fg) / 0.4)' }} title={a.credit}>
              {a.credit}
              {licenceLink(a.credit) && <> · <a href={licenceLink(a.credit)!} target="_blank" rel="noopener noreferrer" className="underline hover:opacity-80">licence</a></>}
            </span>
          )}
          {(i.why || i.options?.length || i.prompt || i.chose || sizeWhy) && (
            <button type="button" onClick={() => setWhyOpen(v => !v)} className="self-start text-[10.5px] font-semibold hover:underline" style={muted} aria-expanded={whyOpen}>
              {whyOpen ? 'Hide why' : 'Why this shot'}
            </button>
          )}
          {whyOpen && (
            <div className="flex flex-col gap-0.5 text-[10.5px] leading-snug" style={muted}>
              {i.options?.length ? <span>Ideas it had: {i.options.map(o => quote(o)).join(' · ')}</span> : null}
              {i.why ? <span>Chose this because: {i.why}</span> : null}
              {i.chose ? <span>{i.chose}</span> : null}
              {sizeWhy ? <span>Its size: {sizeWhy.join(' · ')}</span> : null}
              {i.prompt && sourceName(i) === 'AI picture' ? <span title={i.prompt} className="line-clamp-3">Picture made from: {i.prompt}</span> : null}
            </div>
          )}
        </div>
      </div>
      {swapping && i.alts.length > 1 && (
        <Options alts={i.alts} at={i.at} disabled={busy} onPick={k => { if (k !== i.at) onSwap(k) }} />
      )}
      {remaking && (
        <div className="flex gap-1.5">
          <input value={note} onChange={e => setNote(e.target.value.slice(0, 300))} maxLength={300} disabled={busy}
            placeholder="What to change (optional), e.g. make him older" aria-label="What to change in the new picture"
            className="flex-1 min-w-0 h-7 px-2 rounded-md text-[11.5px] bg-transparent" style={{ border: '1px solid rgb(var(--ed-fg) / 0.16)', color: 'var(--ed-text)' }} />
          <button type="button" className={btn} style={accent} disabled={busy} onClick={() => { onRemake?.(note); setRemaking(false); setNote('') }}>Make</button>
        </div>
      )}
      {removing && (
        <div className="flex flex-wrap gap-1" role="group" aria-label="Why take it out">
          {REMOVE_REASONS.map(r => (
            <button key={r.key} type="button" className={btn} style={plain} onClick={() => { setRemoving(false); onRemove(r.key) }}>{r.label}</button>
          ))}
          <button type="button" className={btn} style={plain} onClick={() => { setRemoving(false); onRemove(null) }}>Just remove</button>
        </div>
      )}
      {busy && busyLabel && <span className="text-[11px]" style={{ color: 'var(--ed-accent-text)' }}>{busyLabel}</span>}
      <div className="flex flex-wrap gap-1.5">
        <button type="button" className={btn} style={plain} onClick={onSeek}>Play</button>
        {i.alts.length > 1 && (
          <button type="button" className={btn} style={swapping ? accent : plain} disabled={busy} onClick={() => setSwapping(v => !v)}
            title="Pick another picture found for this moment">Swap</button>
        )}
        {resizeTo && (
          <button type="button" className={btn} style={plain} disabled={busy} onClick={() => onResize?.(resizeTo)}
            title={resizeTo === 'half' ? 'The picture on top, you below' : 'The picture fills the screen'}>{resizeTo === 'half' ? 'Half screen' : 'Full screen'}</button>
        )}
        {findStock && (
          <button type="button" className={btn} style={plain} disabled={busy} onClick={() => { setSwapping(true); findStock() }}
            title="Search our free stock videos and photos for this moment">Find stock</button>
        )}
        {canRemake && (
          <button type="button" className={btn} style={remaking ? accent : plain} disabled={busy} onClick={() => setRemaking(v => !v)}
            title="Make a new AI picture for this moment">Make again</button>
        )}
        {ownFile && (
          <>
            <button type="button" className={btn} style={plain} disabled={busy} onClick={() => own.current?.click()}
              title="Put a photo of your own here (for a video of your own, drag it from Media onto the B-roll lane)">Use my own</button>
            <input ref={own} type="file" accept="image/*" className="hidden" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) ownFile(f) }} />
          </>
        )}
        <button type="button" className={btn} style={removing ? accent : plain} disabled={busy} onClick={() => setRemoving(v => !v)}>Remove</button>
      </div>
      {/* change it by typing ("at night", "a real photo", "a counter of ₹2 lakh"): the answer shows below */}
      {chatTo && (
        <form className="flex gap-1.5" onSubmit={e => {
          e.preventDefault()
          const m = chat.trim()
          if (!m || busy) return
          setChatReply(null)
          void chatTo(m).then(r => { setChatReply(r); setChat('') })
        }}>
          <input value={chat} onChange={e => setChat(e.target.value)} maxLength={300} placeholder="Change it… e.g. at night, a real photo" aria-label="Change this shot by typing"
            className="flex-1 min-w-0 h-7 px-2 rounded-md text-[11.5px] bg-transparent" style={{ border: '1px solid rgb(var(--ed-fg) / 0.16)', color: 'var(--ed-text)' }} />
          <button type="submit" className={btn} style={accent} disabled={busy || !chat.trim()}>Send</button>
        </form>
      )}
      {chatReply && <span className="text-[11px] leading-snug" style={{ color: 'var(--ed-accent-text)' }} role="status">{chatReply}</span>}
    </li>
  )
}

/** Make my clips' shots it planned but left out, with why (the worker's decision record) */
export interface AiBrollDropped { id: string; at_ms?: number; idea: string; step: string; why: string }

/** The photos' credits, for the post (they are in its caption already): each once with its licence, and a button to copy them */
function CreditsBox({ credits }: { credits: string[] }) {
  const [copied, setCopied] = useState(false)
  const text = creditsToCopy(credits)
  if (!text) return null
  return (
    <div className="rounded-lg p-2 flex flex-col gap-1.5" style={{ background: 'rgb(var(--ed-fg) / 0.04)', border: '1px solid rgb(var(--ed-fg) / 0.08)' }}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12px] font-semibold text-[var(--ed-text)]">Photo credits</span>
        <button type="button" className={btn} style={plain}
          onClick={() => { void navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }).catch(() => {}) }}>
          {copied ? 'Copied ✓' : 'Copy credits'}
        </button>
      </div>
      <p className="text-[10.5px] leading-snug" style={muted}>Already at the end of the post caption. Keep them when you post: the photos&apos; licences ask for it.</p>
      <pre className="text-[10px] leading-snug whitespace-pre-wrap break-words" style={{ color: 'rgb(var(--ed-fg) / 0.55)' }}>{text}</pre>
    </div>
  )
}

function DroppedList({ dropped, onSeek }: { dropped: AiBrollDropped[]; onSeek: (ms: number) => void }) {
  return (
    <details className="rounded-lg p-2" style={{ background: 'var(--ed-panel-2, rgb(255 255 255 / 0.03))', border: '1px solid var(--ed-border, rgb(255 255 255 / 0.08))' }}>
      <summary className="cursor-pointer text-[12px] font-semibold text-[var(--ed-text)]">
        Not shown <span style={muted}>({dropped.length})</span>
      </summary>
      <p className="mt-1 text-[11px] leading-snug" style={muted}>Moments Make my clips thought about and left on the speaker, and why.</p>
      <ul className="mt-1.5 flex flex-col gap-1.5">
        {dropped.map(d => (
          <li key={d.id} className="text-[11.5px] leading-snug">
            {d.at_ms !== undefined
              ? <button type="button" className="font-semibold underline-offset-2 hover:underline text-[var(--ed-text)]" onClick={() => onSeek(d.at_ms!)}>{(d.at_ms / 1000).toFixed(1)} s</button>
              : <span className="font-semibold text-[var(--ed-text)]">—</span>}
            {d.idea ? <span className="text-[var(--ed-text)]"> · {d.idea}</span> : null}
            <span className="block" style={muted}>{d.why}</span>
          </li>
        ))}
      </ul>
    </details>
  )
}

export function AiBrollPanel({ level, usedLevel, onLevel, inClip, suggestions, finding, error, busyKey, busyLabel, onFind, onAdd, onDismiss, onSeek, onSelect, onSwap, onRemove, onFindStock, onRemake, onOwn, aiLabel, dropped, onChat, onResize, undo }: {
  /** How much B-roll Get B-rolls finds (1 Minimal … 5 Max), and the level the suggestions shown were found at */
  level: number
  usedLevel: number | null
  onLevel: (level: number) => void
  inClip: AiBrollInClip[]
  /** null: not asked yet */
  suggestions: AiBrollSuggestion[] | null
  finding: boolean
  error: string | null
  /** What is being added or swapped (`s<index>` / an id) */
  busyKey: string | null
  onFind: () => void
  onAdd: (index: number, alt: number) => void
  onDismiss: (index: number) => void
  onSeek: (ms: number) => void
  onSelect: (b: AiBrollInClip) => void
  onSwap: (b: AiBrollInClip, alt: number) => void
  /** Taken out, with why (null: no reason given) */
  onRemove: (b: AiBrollInClip, reason: string | null) => void
  /** What the busy shot is doing ("Making a new picture… about 1 min") */
  busyLabel?: string | null
  /** Agentic B-roll (2026-12-28): stock for this moment, a new AI picture (with a note), a photo of the creator's own */
  onFindStock?: (b: AiBrollInClip) => void
  onRemake?: (b: AiBrollInClip, note: string) => void
  onOwn?: (b: AiBrollInClip, file: File) => void
  /** The clip shows AI-made pictures: the AI label in the post caption (on), and its switch; null: none shown */
  aiLabel?: { on: boolean; onToggle: () => void } | null
  /** The shots Make my clips left out of this clip, with why (none: the list is hidden) */
  dropped?: AiBrollDropped[] | null
  /** Change one shot by typing (NEXT_PUBLIC_AI_BROLL_CHAT=on): the worker's answer back */
  onChat?: (b: AiBrollInClip, message: string) => Promise<string | null>
  /** B-roll v2 task 9.4 (NEXT_PUBLIC_BROLL_SHARED): one tap full ↔ half, and the editor's Undo (a swap, a size, a removal) */
  onResize?: (b: AiBrollInClip, to: 'full' | 'half') => void
  undo?: { can: boolean; onUndo: () => void } | null
}) {
  const picked = suggestions?.filter(s => s.at !== null).length ?? 0
  return (
    <div className="flex flex-col gap-3 p-3">
      <p className="text-[11.5px] leading-snug" style={muted}>
        The AI reads what is said and puts a stock video or a real photo over the moments where a picture helps, full screen,
        as Make my clips does. Free.
      </p>
      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[12px] font-semibold text-[var(--ed-text)]">How much B-roll</span>
          <span className="text-[12px] font-bold" style={{ color: 'var(--ed-accent-text)' }}>{BROLL_LEVEL_NAMES[level - 1]}</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[10.5px]" style={muted}>Less</span>
          <LevelSlider value={level} onChange={onLevel} disabled={finding} />
          <span className="text-[10.5px]" style={muted}>More</span>
        </div>
        <span className="text-[10.5px] leading-snug" style={muted}>{LEVEL_NOTES[level - 1]}</span>
      </div>
      <button type="button" onClick={onFind} disabled={finding} className="h-9 rounded-lg text-[13px] font-bold disabled:opacity-60" style={accent}>
        {finding ? 'Finding moments… about 20 s' : suggestions ? 'Get B-rolls again' : 'Get B-rolls'}
      </button>
      {suggestions && !finding && usedLevel !== null && usedLevel !== level && (
        <p className="text-[11px]" style={{ color: 'rgb(250 204 21)' }}>These were found at {BROLL_LEVEL_NAMES[usedLevel - 1]}: Get B-rolls again for {BROLL_LEVEL_NAMES[level - 1]}.</p>
      )}
      {error && <p role="alert" className="text-[11.5px]" style={{ color: 'rgb(248 113 113)' }}>{error}</p>}

      {suggestions && !finding && (
        <section className="flex flex-col gap-2" aria-label="Suggestions">
          <h3 className="text-[12px] font-semibold text-[var(--ed-text)]">
            Suggestions <span style={muted}>({picked} picked{suggestions.length > picked ? `, ${suggestions.length - picked} where nothing fit` : ''})</span>
          </h3>
          {suggestions.length
            ? <ul className="flex flex-col gap-2">
              {suggestions.map((s, i) => (
                <SuggestionCard key={`${s.start_ms}-${s.queries[0] ?? i}`} s={s} busy={busyKey === `s${i}`}
                  onAdd={alt => onAdd(i, alt)} onDismiss={() => onDismiss(i)} onSeek={onSeek} />
              ))}
            </ul>
            : <p className="text-[11.5px]" style={muted}>No moment in this clip needs a B-roll: nothing described that a picture would show better.</p>}
        </section>
      )}

      <section className="flex flex-col gap-2" aria-label="AI B-rolls in this clip">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[12px] font-semibold text-[var(--ed-text)]">In this clip <span style={muted}>({inClip.length})</span></h3>
          {undo && (
            <button type="button" className={btn} style={plain} disabled={!undo.can} onClick={undo.onUndo} title="Undo the last change (Ctrl+Z)">Undo</button>
          )}
        </div>
        {aiLabel && (
          <div className="rounded-lg p-2 flex flex-col gap-1.5" style={{ background: 'rgb(124 92 255 / 0.10)', border: '1px solid rgb(124 92 255 / 0.35)' }}>
            <span className="text-[11.5px] leading-snug text-[var(--ed-text)]">
              This clip has AI-made pictures. India&apos;s rules ask realistic AI visuals to be labelled, and Instagram and YouTube ask you to mark it when you post.
            </span>
            <button type="button" className={btn} style={aiLabel.on ? accent : plain} onClick={aiLabel.onToggle} aria-pressed={aiLabel.on}
              title="A line in the post caption: “Contains AI-generated visuals.”">
              {aiLabel.on ? 'AI label is in the caption ✓' : 'Add the AI label to the caption'}
            </button>
          </div>
        )}
        {inClip.length
          ? <ul className="flex flex-col gap-2">
            {inClip.map(b => (
              <InClipRow key={b.id} b={b} busy={busyKey === b.id} busyLabel={busyKey === b.id ? busyLabel : null} onSeek={() => onSelect(b)} onSwap={alt => onSwap(b, alt)}
                onRemove={reason => onRemove(b, reason)} onFindStock={onFindStock ? () => onFindStock(b) : undefined}
                onRemake={onRemake ? note => onRemake(b, note) : undefined} onOwn={onOwn ? file => onOwn(b, file) : undefined}
                onChat={onChat ? message => onChat(b, message) : undefined} onResize={onResize ? to => onResize(b, to) : undefined} />
            ))}
          </ul>
          : <p className="text-[11.5px]" style={muted}>None yet. Make my clips adds them when its B-roll switch is on, or use Get B-rolls.</p>}
        {dropped && dropped.length > 0 && <DroppedList dropped={dropped} onSeek={onSeek} />}
        <CreditsBox credits={inClip.filter(b => !b.hidden).flatMap(b => { const c = b.info.alts[b.info.at]?.credit; return c ? [c] : [] })} />
      </section>
    </div>
  )
}
