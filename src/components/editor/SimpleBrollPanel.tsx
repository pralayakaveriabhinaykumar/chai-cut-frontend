'use client'
/**
 * B-roll in Simple Pro mode (spec 008 stage 5): the Pro edit's B-roll shots in a list. Click one (or click it on the
 * video) → swap it for a stock clip, use your own clip, or remove it (the speaker shows there again).
 */
import { useEffect, useRef, useState } from 'react'
import type { BrollItem } from '@/modules/editor/proBroll'
import type { StockResult } from './BrollPanel'
import { useVideoUpload } from '@/modules/upload/useVideoUpload'
import { ACCEPTED_VIDEO_EXTENSIONS } from '@chai-cut/shared'

export type SimpleBroll = BrollItem & { url?: string }
type View = 'menu' | 'stock' | 'own'

const muted = (a: number) => `rgb(var(--ed-fg) / ${a})`
const clock = (ms: number) => { const s = Math.max(0, Math.round(ms / 100) / 10); return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}` }
const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`
const keyOf = (i: BrollItem) => i.ids[0]

export function SimpleBrollPanel({ items, picked, suggestFor, onPick, onBack, onRemove, onSwapStock, onUseOwn }: {
  items: SimpleBroll[]
  /** The picked B-roll (its first part's id) */
  picked: string | null
  /** What to search stock for, for this B-roll (the words said while it shows) */
  suggestFor: (item: BrollItem) => string
  onPick: (item: BrollItem) => void
  onBack: () => void
  onRemove: (item: BrollItem) => void
  onSwapStock: (item: BrollItem, result: StockResult) => Promise<void>
  onUseOwn: (item: BrollItem, videoId: string) => Promise<void>
}) {
  const item = picked ? items.find(i => keyOf(i) === picked) ?? null : null
  if (!item) return (
    <div className="flex flex-col gap-3 p-4" data-broll-panel>
      <p className="text-xs" style={{ color: muted(0.55) }}>Click one to swap it or take it out. You can also click it on the video.</p>
      {items.length ? (
        <div className="flex flex-col gap-1.5" data-broll-list>
          {items.map(i => (
            <button key={keyOf(i)} type="button" onClick={() => onPick(i)} data-broll-item={keyOf(i)} data-broll-video={i.videoId} data-broll-len={i.end_ms - i.start_ms}
              className="flex items-center gap-3 rounded-md p-1.5 text-left"
              style={{ background: muted(0.05), border: `1px solid ${muted(0.1)}`, color: 'rgb(var(--ed-fg))' }}>
              <Thumb url={i.url} />
              <span className="flex flex-col min-w-0">
                <span className="text-sm">B-roll {i.n}</span>
                <span className="text-xs tabular-nums" style={{ color: muted(0.5) }}>{clock(i.start_ms)} · {secs(i.end_ms - i.start_ms)}</span>
              </span>
            </button>
          ))}
        </div>
      ) : <p className="text-sm" style={{ color: muted(0.6) }}>This video has no B-roll.</p>}
    </div>
  )
  return <Picked key={keyOf(item)} item={item} suggestion={suggestFor(item)} onBack={onBack} onRemove={onRemove} onSwapStock={onSwapStock} onUseOwn={onUseOwn} />
}

function Thumb({ url, big = false }: { url?: string; big?: boolean }) {
  const w = big ? 120 : 40, h = Math.round(w * 16 / 9)
  return url
    // eslint-disable-next-line jsx-a11y/media-has-caption
    ? <video src={`${url}#t=0.4`} preload="metadata" muted playsInline className="shrink-0 rounded object-cover" style={{ width: w, height: h, background: '#000' }} />
    : <span className="shrink-0 rounded" style={{ width: w, height: h, background: muted(0.1) }} />
}

function Picked({ item, suggestion, onBack, onRemove, onSwapStock, onUseOwn }: {
  item: SimpleBroll; suggestion: string
  onBack: () => void; onRemove: (item: BrollItem) => void
  onSwapStock: (item: BrollItem, result: StockResult) => Promise<void>; onUseOwn: (item: BrollItem, videoId: string) => Promise<void>
}) {
  const [view, setView] = useState<View>('menu')
  const [sure, setSure] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async (f: () => Promise<void>) => {
    setBusy(true); setError(null)
    try { await f(); setView('menu') } catch (e) { setError(e instanceof Error ? e.message : 'That did not work. Try again.') } finally { setBusy(false) }
  }
  return (
    <div className="flex flex-col gap-4 p-4" data-broll-panel data-broll-picked={keyOf(item)} data-broll-video={item.videoId} data-broll-len={item.end_ms - item.start_ms}>
      <button type="button" onClick={view === 'menu' ? onBack : () => setView('menu')} data-broll-back className="self-start text-xs font-medium hover:underline" style={{ color: muted(0.7) }}>
        ← {view === 'menu' ? 'All B-roll' : `B-roll ${item.n}`}
      </button>
      <div className="flex gap-3 items-start">
        <Thumb url={item.url} big />
        <div className="flex flex-col gap-0.5">
          <p className="text-sm font-semibold" style={{ color: 'rgb(var(--ed-fg))' }}>B-roll {item.n}</p>
          <p className="text-xs tabular-nums" style={{ color: muted(0.55) }}>{clock(item.start_ms)} · {secs(item.end_ms - item.start_ms)}</p>
        </div>
      </div>
      {error && <p className="text-xs" role="alert" style={{ color: '#f87171' }}>{error}</p>}
      {view === 'menu' && (
        <div className="flex flex-col gap-2">
          <button type="button" onClick={() => setView('stock')} data-broll-swap className="rounded-md px-3 py-2 text-sm font-semibold text-left" style={{ background: '#c8ff00', color: '#000' }}>Swap for a stock clip</button>
          <button type="button" onClick={() => setView('own')} data-broll-own className="rounded-md px-3 py-2 text-sm text-left" style={{ border: `1px solid ${muted(0.15)}`, color: 'rgb(var(--ed-fg))' }}>Use my own clip</button>
          {sure ? (
            <div className="flex items-center gap-2" data-broll-remove-confirm>
              <span className="text-xs flex-1" style={{ color: muted(0.7) }}>Take it out? You show there instead.</span>
              <button type="button" onClick={() => setSure(false)} className="rounded-md px-2.5 py-1.5 text-xs" style={{ border: `1px solid ${muted(0.15)}`, color: 'rgb(var(--ed-fg))' }}>Keep</button>
              <button type="button" onClick={() => onRemove(item)} data-broll-remove-yes className="rounded-md px-2.5 py-1.5 text-xs font-semibold" style={{ background: '#ef4444', color: '#fff' }}>Remove</button>
            </div>
          ) : (
            <button type="button" onClick={() => setSure(true)} data-broll-remove className="self-start rounded-md px-3 py-1.5 text-xs font-medium mt-1" style={{ border: '1px solid rgb(239 68 68 / 0.5)', color: '#ef4444' }}>Remove this B-roll</button>
          )}
        </div>
      )}
      {view === 'stock' && <StockSearch suggestion={suggestion} busy={busy} onUse={r => run(() => onSwapStock(item, r))} />}
      {view === 'own' && <OwnClip busy={busy} onUploaded={id => run(() => onUseOwn(item, id))} />}
    </div>
  )
}

function StockSearch({ suggestion, busy, onUse }: { suggestion: string; busy: boolean; onUse: (r: StockResult) => void }) {
  const [query, setQuery] = useState(suggestion)
  const [results, setResults] = useState<StockResult[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const asked = useRef('')
  async function search(term: string) {
    const t = term.trim()
    if (!t) return
    asked.current = t; setSearching(true); setError(null)
    try {
      const res = await fetch(`/api/stock/search?q=${encodeURIComponent(t)}`)
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error ?? 'Search did not work. Try again.')
      if (asked.current === t) setResults(data.items ?? [])
    } catch (e) { setError(e instanceof Error ? e.message : 'Search did not work. Try again.') } finally { setSearching(false) }
  }
  useEffect(() => { void search(suggestion) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="flex flex-col gap-3" data-broll-stock>
      <form className="flex gap-2" onSubmit={e => { e.preventDefault(); void search(query) }}>
        <input value={query} onChange={e => setQuery(e.target.value)} aria-label="Search stock clips" placeholder="What should it show?"
          className="flex-1 min-w-0 rounded-md px-2.5 py-1.5 text-sm" style={{ background: muted(0.06), color: 'rgb(var(--ed-fg))', border: `1px solid ${muted(0.12)}` }} />
        <button type="submit" disabled={searching} className="rounded-md px-3 text-xs font-semibold" style={{ background: muted(0.1), color: 'rgb(var(--ed-fg))' }}>Search</button>
      </form>
      {error && <p className="text-xs" style={{ color: '#f87171' }}>{error}</p>}
      {searching && <p className="text-xs" style={{ color: muted(0.5) }}>Searching…</p>}
      {busy && <p className="text-xs" style={{ color: muted(0.7) }}>Putting it in…</p>}
      {results && !searching && (results.length ? (
        <div className="grid grid-cols-2 gap-2" data-broll-results>
          {results.slice(0, 12).map(r => (
            <button key={r.ref} type="button" disabled={busy} onClick={() => onUse(r)} title={r.title}
              className="relative rounded-md overflow-hidden disabled:opacity-50" style={{ aspectRatio: '16/10', background: '#000' }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={r.thumb} alt={r.title} className="w-full h-full object-cover" />
              <span className="absolute bottom-1 right-1 text-[10px] px-1 rounded" style={{ background: 'rgb(0 0 0 / 0.6)', color: '#fff' }}>{Math.round(r.duration)} s</span>
            </button>
          ))}
        </div>
      ) : <p className="text-xs" style={{ color: muted(0.55) }}>Nothing found. Try other words.</p>)}
    </div>
  )
}

function OwnClip({ busy, onUploaded }: { busy: boolean; onUploaded: (videoId: string) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const upload = useVideoUpload(id => onUploaded(id), { asset: true })
  const loading = upload.state.phase === 'uploading' || upload.state.phase === 'finishing'
  const failed = upload.state.phase === 'failed' ? upload.state.error : null
  return (
    <div className="flex flex-col gap-3" data-broll-own-upload>
      <input ref={input} type="file" accept={ACCEPTED_VIDEO_EXTENSIONS.join(',')} className="hidden" aria-label="Choose your clip"
        onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) { upload.cancel(); upload.start(f) } }} />
      <button type="button" disabled={loading || busy} onClick={() => input.current?.click()}
        className="flex flex-col items-center gap-1 rounded-xl py-6 disabled:opacity-50" style={{ border: `2px dashed ${muted(0.14)}` }}>
        <span className="text-sm font-semibold" style={{ color: 'rgb(var(--ed-fg))' }}>{loading ? `Uploading… ${upload.state.progress}%` : busy ? 'Putting it in…' : 'Choose a clip from your device'}</span>
        <span className="text-[11px]" style={{ color: muted(0.45) }}>MP4, MOV or WebM. It plays from its start; a shorter clip ends the B-roll early.</span>
      </button>
      {failed && <p className="text-xs" style={{ color: '#f87171' }}>{failed}</p>}
    </div>
  )
}
