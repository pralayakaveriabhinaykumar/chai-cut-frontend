'use client'

import { memo, useEffect, useRef, useState } from 'react'
import { Spinner } from '@/components/ui/spinner'
import { TopUpLink } from '@/components/ui/credits-badge'
import { drawCover } from '@/modules/thumbnail/draw'
import type { Cover } from '@/modules/thumbnail/pen'
import { MAX_TEXT, photosOf, styleOrder, type Custom, type Rows, type ThumbChoice, type ThumbLang, type ThumbReady, type ThumbState } from '@/modules/thumbnail/types'

// What the clip board's Thumbnail window and the editor's Thumbnail tool share

export interface ThumbClip { id: string; title: string }
export const EMPTY: ThumbChoice = { style: null, photo: 0, texts: {}, sticker: null }
/** The covers' lines and quiet text follow the editor's theme; on the window (always dark) they fall back to white */
export const fg = (a: number) => `rgb(var(--ed-fg, 255 255 255) / ${a})`
export const BTN = 'inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition-colors hover:bg-[rgb(var(--ed-fg,255_255_255)/0.1)] disabled:opacity-40'

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init && { ...init, headers: { 'Content-Type': 'application/json', ...init.headers } })
  const data = await res.json().catch(() => ({})) as T & { error?: string }
  if (!res.ok) throw new Error(data.error ?? 'Something went wrong. Please try again.')
  return data
}
export const why = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Please try again.')
/** A cover downloaded: told to the covers' log (phase 5), never in the way of the download */
export function toldDownloaded(clipId: string, style: number | null | undefined) {
  if (style == null) return
  void fetch(`/api/clips/${clipId}/thumbnail/downloaded`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ style }) }).catch(() => {})
}
/** The Thumbnail button's call: starts the clips without one, gives back the others. `text`: typed words, for a clip with no captions */
export const makeThumbs = (ids: string[], again = false, text?: Rows, lang?: ThumbLang) => api<{ clips: ThumbState[] }>('/api/clips/thumbnails', { method: 'POST', body: JSON.stringify({ clip_ids: ids, again, text, lang }) }).then(d => d.clips)
export const readThumbs = (ids: string[]) => api<{ clips: ThumbState[] }>(`/api/clips/thumbnails?ids=${ids.join(',')}`).then(d => d.clips)
/** `set`: the covers the changes are for (made again meanwhile: they are not put on the new ones) */
export const keepChoice = (clipId: string, c: ThumbChoice, set?: string) => fetch(`/api/clips/${clipId}/thumbnail`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...c, set }), keepalive: JSON.stringify(c).length < 60_000 })

export const fileName = (title: string) => `${title.replace(/[\\/:*?"<>|\n]+/g, ' ').trim().slice(0, 80) || 'Clip'} - cover.jpg`
/** Saves pictures: phones get their share sheet (Save to Photos), computers a download each */
export async function saveFiles(files: File[]) {
  if (window.matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files })) {
    try { await navigator.share({ files }); return } catch (e) { if ((e as Error).name === 'AbortError') return }
  }
  for (const f of files) {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(f); a.download = f.name
    document.body.appendChild(a); a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
    if (files.length > 1) await new Promise(r => setTimeout(r, 350))   // (browsers drop downloads started together)
  }
}

/** The cover a clip is saved with: the one picked, else the first (one picked among covers no longer shown: the first) */
export const styleOf = (t: ThumbReady, c: ThumbChoice) => { const o = styleOrder(t.plan); return c.style !== null && o.includes(c.style) ? c.style : o[0] }
/** Whether a clip made has covers: real moments of it with its title (2026-12-24) */
export const hasCovers = (t: ThumbReady) => styleOrder(t.plan).length > 0
/** Why a clip made has no covers: no frame of it made a cover that reads on a phone */
const TOO_LONG = 'Your title is too long to read on a phone. Make it shorter, then press Make again.'
export const noCovers = (t: ThumbReady) => t.plan.note === 'too_long' ? TOO_LONG : t.plan.note === 'none_passed' ? 'None of the covers made for this clip was good enough to show. Press Make again to try once more.' : 'No moment of this clip made a clear cover this time. Press Make again.'
/** While covers come one group after another: how many are there of those being made (user 2026-12-24: "8 of 20") */
export const comingText = (t: ThumbReady, shown: number) => (t.plan.coming && t.plan.coming > shown ? `${shown} of ${t.plan.coming} covers, more coming…` : 'Finishing…')
/** While covers are made again, and when none came */
export const REMAKING = 'New covers are being made. These stay until the first one is ready.'
export const notRemade = (t: ThumbReady) => t.plan.note === 'too_long' ? `${TOO_LONG} Your covers are as they were.` : t.plan.note === 'none_passed' ? 'None of the new covers was good enough to show, so your covers are as they were.' : 'New covers couldn’t be made this time. Your covers are as they were.'
/** A thin set, said plainly (the worker's word: it tried once more and these are all that were good enough) */
export const fewCovers = (t: ThumbReady) => { const n = styleOrder(t.plan).length; return t.plan.note === 'few' && n && !t.more && !t.remaking ? `Only ${n} cover${n === 1 ? '' : 's'} of this clip ${n === 1 ? 'was' : 'were'} good enough to show. Press Make again to try for more.` : null }
/** The language was changed and some covers' words did not come right in it: those went (all of them: nothing was changed) */
export const LanguageNote = ({ t }: { t: ThumbReady }) => t.plan.note === 'language_dropped' && !t.remaking ? <p role="status" className="text-[12px] leading-relaxed text-white/75">Some titles did not come out right in the new language, so they were not used. Press Make again for a full set.</p> : null
export const isCustom = (c: Custom | undefined) => !!c && (c.items.length > 0 || Object.keys(c.o).length > 0)
/** What the covers are drawn from, as text: a poll gives new links to the same files, which must not redraw them */
export const drawnFrom = (id: string, t: ThumbReady, c: ThumbChoice, who: string | null | undefined = c.who) => {
  const path = (u: string | null | undefined) => u?.split('?')[0]
  const ps = photosOf(t, who)
  return JSON.stringify([id, who ?? null, { ...t.plan, designs: t.plan.designs?.map(d => ({ ...d, back: { ...d.back, url: path(d.back.url) }, ...(d.paint ? { paint: { ...d.paint, url: path(d.paint.url) } } : {}) })) }, path((ps[c.photo] ?? ps[0])?.url), c.texts, c.sticker, c.photo, path(t.brand?.logo), t.brand?.name, t.brand?.colors,
    Object.values(c.custom ?? {}).flatMap(x => x.items.map(i => [i.key && path(t.uploads[i.key]), i.sticker, i.text]))])
}

export const Card = memo(function Card({ cover, style, name, custom, on, first, width = 432, onPick }: {
  cover: Cover | null; style: number; name: string; custom?: Custom; on: boolean; width?: number
  /** Drawn before the others: the one being typed on */
  first: boolean; onPick: (style: number) => void
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (!cover) return
    // One after another, off the typing: 20 pictures in one go would hold the page up
    const t = setTimeout(() => { if (ref.current) drawCover(ref.current, cover, style, width, custom) }, first ? 0 : 120 + (style % 100) * 12)
    return () => clearTimeout(t)
  }, [cover, style, first, custom, width])
  return (
    <button type="button" data-style={style} aria-pressed={on} onClick={() => onPick(style)} className="snap-center shrink-0 min-w-0 flex flex-col gap-1.5 text-left rounded-2xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#c8ff00]">
      {/* The picked one: the one Download saves (user, 2026-12-10: plain to see which it is) */}
      <span className="relative block w-full">
        <canvas ref={ref} aria-label={name} className="block w-full rounded-xl transition-shadow" style={{ aspectRatio: '9 / 16', background: fg(0.05), boxShadow: on ? '0 0 0 3px #c8ff00, 0 0 18px rgba(200,255,0,0.35)' : `0 0 0 1px ${fg(0.14)}` }} />
        {on && (
          <span className="absolute left-1.5 top-1.5 h-5 pl-1 pr-1.5 inline-flex items-center gap-1 rounded-full text-[10px] font-bold text-black bg-[#c8ff00]" style={{ boxShadow: '0 2px 6px rgba(0,0,0,0.45)' }}>
            <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 6.2l2.3 2.3 4.7-5" stroke="currentColor" strokeWidth="1.9" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>Selected
          </span>
        )}
      </span>
      <span className="px-0.5 text-[12px] truncate" style={{ color: on ? '#c8ff00' : fg(0.6), fontWeight: on ? 700 : 500 }}>{name}{isCustom(custom) && <span style={{ color: fg(0.45), fontWeight: 500 }}> · yours</span>}</span>
    </button>
  )
})

/** A clip with no captions: make them (with the price), or type the cover's words */
export function NoWords({ state, onCaptions, onType }: { state: Extract<ThumbState, { status: 'no_words' }>; onCaptions: () => Promise<void>; onType: (t: Rows) => Promise<void> }) {
  const [typing, setTyping] = useState(false)
  const [t, setT] = useState<Rows>({ top: '', key: '', bottom: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async (f: () => Promise<void>) => { setBusy(true); setError(null); try { await f() } catch (e) { setError(why(e)) } finally { setBusy(false) } }
  const making = state.captions === 'making', silent = state.captions === 'silent', form = typing || silent
  if (making) return (
    <div role="status" className="flex flex-col items-center gap-3 text-center">
      <Spinner />
      <p className="text-sm font-semibold">Making this clip&rsquo;s captions</p>
      <p className="text-[13px]" style={{ color: fg(0.6) }}>Your covers start by themselves when they are ready.</p>
    </div>
  )
  return (
    <div className="w-full max-w-[380px] flex flex-col gap-3 text-center">
      <p className="text-sm font-semibold">{silent ? 'No speech was found in this clip' : state.captions === 'failed' ? 'The captions could not be made' : 'This clip has no captions yet'}</p>
      <p className="text-[13px] leading-relaxed" style={{ color: fg(0.6) }}>{form ? 'Type the words for your cover.' : 'The cover’s words come from what is said in the clip, so it needs captions first.'}</p>
      {form ? (
        <form className="flex flex-col gap-2 text-left" onSubmit={e => { e.preventDefault(); void run(() => onType(t)) }}>
          {([['top', 'First line (if you like)'], ['key', 'Big word'], ['bottom', 'Last line (if you like)']] as const).map(([k, label]) => (
            <input key={k} aria-label={label} placeholder={label} value={t[k]} maxLength={MAX_TEXT} onChange={e => setT({ ...t, [k]: e.target.value })}
              className="h-10 px-3 rounded-lg text-base sm:text-sm outline-none" style={{ background: fg(0.06), border: `1px solid ${fg(0.14)}`, color: fg(1) }} />
          ))}
          <button type="submit" disabled={busy || !t.key.trim()} className="h-10 rounded-lg text-[13px] font-bold text-black bg-[#c8ff00] disabled:opacity-50 inline-flex items-center justify-center gap-2">{busy && <Spinner />}Make covers</button>
        </form>
      ) : (
        <button type="button" disabled={busy} onClick={() => run(onCaptions)} className="h-10 rounded-lg text-[13px] font-bold text-black bg-[#c8ff00] disabled:opacity-50 inline-flex items-center justify-center gap-2">
          {busy && <Spinner />}Make captions{state.credits > 0 ? ` · ${state.credits} credits` : ''}
        </button>
      )}
      {!silent && <button type="button" disabled={busy} onClick={() => setTyping(v => !v)} className="text-[13px] underline" style={{ color: fg(0.7) }}>{typing ? 'Use captions instead' : 'Type the words myself'}</button>}
      {error && <p role="alert" className="text-[13px]" style={{ color: '#f87171' }}>{error}<TopUpLink message={error} /></p>}
    </div>
  )
}

export const ThumbnailIcon = ({ size = 13 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="5" y="2.5" width="14" height="19" rx="2.5" /><circle cx="12" cy="9.5" r="2.6" /><path d="M8.5 17.5h7" /></svg>
)
