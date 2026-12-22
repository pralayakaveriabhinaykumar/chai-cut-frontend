'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Spinner } from '@/components/ui/spinner'
import { usePolling } from '@/lib/usePolling'
import { coverFile, freeLayers, loadCover, stickerUrl } from '@/modules/thumbnail/draw'
import type { Cover } from '@/modules/thumbnail/pen'
import { COVER_PICTURES, designOf, fieldsOf, MAX_TEXT, photosOf, STICKERS, styleName, styleOrder, TEXT_FIELDS, textsOf, type TextField, type ThumbChoice, type ThumbState } from '@/modules/thumbnail/types'
import { api, Card, drawnFrom, NOT_REMADE, REMAKING, EMPTY, fileName, isCustom, keepChoice, makeThumbs, NoWords, readThumbs, saveFiles, styleOf, hasCovers, noCovers, ThumbnailIcon, why, type ThumbClip } from './shared'

export { ThumbnailIcon, type ThumbClip } from './shared'

// ── A clip's thumbnail: 6 covers to swipe, the other 14 under "More styles" ────
// Opening it makes the clips' thumbnails (the saved ones come back as they are, with no new AI call). The covers
// are drawn here, in the browser: changing the words, photo, sticker or style costs nothing. Moving things about and
// adding text and photos: the editor's Thumbnail tool (CoverStudio.tsx), which Customize opens.

const line = 'rgba(255,255,255,0.14)'
const quiet = 'h-9 px-3.5 inline-flex items-center justify-center gap-2 rounded-lg text-[13px] font-semibold text-white/85 transition-colors hover:bg-white/10 disabled:opacity-40'

export function ThumbnailDialog({ clips, onClose, videoReady, onVideo, onCustomize }: {
  clips: ThumbClip[]
  onClose: () => void
  /** The clip has an up-to-date export: "Cover + video" saves both (an export is never started from here) */
  videoReady?: (clipId: string) => boolean
  onVideo?: (clipId: string) => void
  /** Opens the clip in the editor's Thumbnail tool (computers: the phone editor doesn't have it) */
  onCustomize?: (clipId: string) => void
}) {
  const [states, setStates] = useState<Record<string, ThumbState>>({})
  const [choices, setChoices] = useState<Record<string, ThumbChoice>>({})
  const [at, setAt] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<'save' | 'all' | 'again' | 'open' | null>(null)
  const [sure, setSure] = useState(false)
  const [more, setMore] = useState(false)
  const [cover, setCover] = useState<Cover | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const strip = useRef<HTMLDivElement>(null)
  const words = useRef<HTMLDivElement>(null)
  const clip = clips[Math.min(at, clips.length - 1)]
  const ids = useMemo(() => clips.map(c => c.id), [clips])
  const state = states[clip.id]
  const ready = state?.status === 'done' ? state : null
  const choice = choices[clip.id] ?? ready?.choice ?? EMPTY

  const seen = useRef<Record<string, ThumbState>>({}), unsaved = useRef(new Map<string, ThumbChoice>())
  const take = useCallback((list: ThumbState[]) => {
    // (made again: the changes were the old covers', which stay until the first new one is there; user 2026-12-22)
    for (const s of list) {
      const was = seen.current[s.clip_id]
      if (was?.status === 'done' && s.status === 'done') {
        if (was.set !== s.set) { unsaved.current.delete(s.clip_id); setChoices(({ [s.clip_id]: _, ...rest }) => rest) }
        else if (was.remaking && !s.remaking) setError(NOT_REMADE)
      }
      seen.current[s.clip_id] = s
    }
    setStates(old => ({ ...old, ...Object.fromEntries(list.map(s => [s.clip_id, s])) }))
  }, [])
  const start = useCallback(async (which: string[], again = false) => {
    setError(null)
    try { take(await makeThumbs(which, again)) } catch (e) { setError(why(e)) }
  }, [take])
  const begun = useRef(false)
  useEffect(() => { if (!begun.current) { begun.current = true; start(ids) } }, [start, ids])
  const waiting = ids.filter(id => { const s = states[id]; return s?.status === 'queued' || s?.status === 'running' || !!s?.more })
  usePolling(async () => take(await readThumbs(waiting)), waiting.length > 0)
  // Captions being made: asked again until they are there, which starts the clip's covers
  const captioning = ids.filter(id => { const s = states[id]; return s?.status === 'no_words' && s.captions === 'making' })
  usePolling(async () => take(await makeThumbs(captioning)), captioning.length > 0)

  // Keys stay in here (the editor behind plays, splits and deletes on them); Esc closes
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const el = root.current, before = document.activeElement as HTMLElement | null
    el?.focus()
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation()
      if (e.key === 'Escape') close.current()
      if (e.key !== 'Tab' || !el) return
      const all = [...el.querySelectorAll<HTMLElement>('button:not(:disabled), input')], end = e.shiftKey ? all[0] : all[all.length - 1]
      if (all.length && (document.activeElement === end || (e.shiftKey && document.activeElement === el))) { e.preventDefault(); (e.shiftKey ? all[all.length - 1] : all[0]).focus() }
    }
    el?.addEventListener('keydown', onKey)
    return () => { el?.removeEventListener('keydown', onKey); freeLayers(); before?.focus?.() }
  }, [])

  // The photo, fonts and words of the clip on screen, ready to draw. (A poll gives new links to the same files: only
  // what is drawn counts)
  const drawn = ready && drawnFrom(clip.id, ready, choice)
  const latest = useRef({ ready, choice })
  latest.current = { ready, choice }
  const shownFor = useRef<string | null>(null)
  useEffect(() => {
    if (shownFor.current !== clip.id) { setCover(null); shownFor.current = clip.id }
    const { ready: r, choice: c } = latest.current
    if (!drawn || !r) return
    let off = false
    loadCover(r, c).then(x => { if (!off) { setCover(x); setError(null) } }, e => { if (!off) setError((e as Error).message) })
    return () => { off = true }
  }, [drawn, clip.id])

  // Kept a moment after the last change
  const flush = useCallback(() => {
    const all = [...unsaved.current].map(([id, c]) => { const s = seen.current[id]; return keepChoice(id, c, s?.status === 'done' ? s.set : undefined).catch(() => {}) })
    unsaved.current.clear()
    return Promise.all(all)
  }, [])
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); void flush() }, [flush])
  const change = useCallback((c: Partial<ThumbChoice>) => {
    const next = { ...latest.current.choice, ...c }
    setChoices(all => ({ ...all, [clip.id]: next }))
    unsaved.current.set(clip.id, next)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(flush, 700)
  }, [clip.id, flush])

  // (the covers: the AI's designs; the 20 pre-built styles are gone, 2026-12-19)
  const order = ready ? styleOrder(ready.plan) : []
  const picked = ready ? styleOf(ready, choice) : 0
  const first = order.length
  const all = more
  const texts = ready ? textsOf(ready.plan, choice, ready.brand) : null
  const fields = ready && picked ? fieldsOf(ready.plan, picked) : []
  // (painted: its people are in the picture, no photo or sticker to choose)
  const painted = !!ready && !!designOf(ready.plan, picked)?.paint
  const pickedRef = useRef(picked)
  pickedRef.current = picked
  // A tap picks the cover; a tap on the picked one goes to its words
  const pick = useCallback((style: number) => {
    if (style === pickedRef.current) words.current?.querySelector('input')?.focus()
    else change({ style })
  }, [change])

  function go(i: number) { setAt(i); setMore(false); setSure(false); setError(null); strip.current?.scrollTo({ left: 0 }) }
  async function customize() {
    setBusy('open')
    if (timer.current) clearTimeout(timer.current)
    await flush()   // (the editor reads what is saved)
    onCustomize?.(clip.id)
  }
  const changed = Object.keys(choice.texts).length > 0 || Object.values(choice.custom ?? {}).some(isCustom)
  async function again() {
    // (the user's words and changes go with the old covers: asked once)
    if (changed && !sure) { setSure(true); return }
    setSure(false)
    setBusy('again')
    // (the old covers stay as they are, with what was typed, until the first new one is there)
    await flush()
    await start([clip.id], true)
    setBusy(null)
  }
  async function save(withVideo = false) {
    if (!cover) return
    setBusy('save'); setError(null)
    try {
      await saveFiles([new File([await coverFile(cover, picked, choice.custom?.[picked])], fileName(clip.title), { type: 'image/jpeg' })])
      if (withVideo) onVideo?.(clip.id)
    } catch (e) { setError((e as Error).message) } finally { setBusy(null) }
  }
  async function saveAll() {
    setBusy('all'); setError(null)
    try {
      const files: File[] = []
      for (const c of clips) {
        const t = states[c.id]
        if (t?.status !== 'done' || !hasCovers(t)) continue
        const ch = choices[c.id] ?? t.choice ?? EMPTY
        files.push(new File([await coverFile(await loadCover(t, ch), styleOf(t, ch), ch.custom?.[styleOf(t, ch)])], fileName(c.title), { type: 'image/jpeg' }))
      }
      await saveFiles(files)
    } catch (e) { setError((e as Error).message) } finally { setBusy(null) }
  }
  const doneCount = ids.filter(id => { const t = states[id]; return t?.status === 'done' && hasCovers(t) }).length

  const note = !state ? (error ? null : 'busy')
    : state.status === 'queued' || state.status === 'running' ? 'busy'
    : state.status === 'no_words' ? null
    : state.status === 'unavailable' ? 'Thumbnails are being set up. Try again in a few minutes.'
    : state.status === 'failed' || state.status === 'none' ? 'The thumbnail could not be made this time.' : null

  return createPortal(
    <div className="fixed inset-0 z-[200] flex items-center justify-center sm:p-5" style={{ background: 'rgba(0,0,0,0.72)', backdropFilter: 'blur(4px)' }}
      onPointerDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div ref={root} role="dialog" aria-modal="true" aria-label="Thumbnail" tabIndex={-1}
        className="w-full h-full sm:h-auto sm:max-h-full max-w-[1120px] flex flex-col sm:rounded-2xl overflow-hidden outline-none text-white" style={{ background: '#131316', border: `1px solid ${line}` }}>
        <header className="shrink-0 flex items-center gap-3 px-4 sm:px-5 h-14" style={{ borderBottom: `1px solid ${line}` }}>
          <h2 className="text-[15px] font-bold shrink-0">Thumbnail</h2>
          <span className="flex-1 min-w-0 truncate text-[13px] text-white/60">{clip.title}</span>
          {clips.length > 1 && (
            <span className="shrink-0 flex items-center gap-1 text-[13px] tabular-nums">
              <button type="button" aria-label="Previous clip" disabled={at === 0} onClick={() => go(at - 1)} className="w-9 h-9 rounded-lg hover:bg-white/10 disabled:opacity-30">‹</button>
              {at + 1} of {clips.length}
              <button type="button" aria-label="Next clip" disabled={at === clips.length - 1} onClick={() => go(at + 1)} className="w-9 h-9 rounded-lg hover:bg-white/10 disabled:opacity-30">›</button>
            </span>
          )}
          <button type="button" aria-label="Close" onClick={onClose} className="shrink-0 w-9 h-9 rounded-lg text-lg text-white/70 hover:bg-white/10">×</button>
        </header>

        <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-5 py-4 flex flex-col gap-5">
          {note === 'busy' && (
            <div role="status" className="min-h-[300px] flex flex-col items-center justify-center gap-3 text-center">
              <Spinner />
              <p className="text-sm font-semibold">Making your covers</p>
              <p className="text-[13px] text-white/60">Cutting out the people, then painting the covers: a few minutes. You can close this and come back.</p>
            </div>
          )}
          {note && note !== 'busy' && (
            <div className="min-h-[300px] flex flex-col items-center justify-center gap-4 text-center">
              <p className="text-sm text-white/80 max-w-[420px] leading-relaxed">{note}</p>
              {state?.status !== 'unavailable' && <button type="button" onClick={() => start([clip.id])} className={quiet} style={{ border: `1px solid ${line}` }}>Try again</button>}
            </div>
          )}
          {state?.status === 'no_words' && (
            <div className="min-h-[300px] flex items-center justify-center">
              <NoWords key={clip.id} state={state}
                onCaptions={async () => { await api('/api/transcribe/retranscribe', { method: 'POST', body: JSON.stringify({ clip_id: clip.id, language_code: 'unknown' }) }); take([{ ...state, captions: 'making' }]) }}
                onType={async t => take(await makeThumbs([clip.id], false, t))} />
            </div>
          )}
          {ready && texts && (
            <>
              <div ref={strip} className={`shrink-0 grid gap-3 p-1 ${all ? 'grid-cols-2 sm:grid-cols-4 lg:grid-cols-6' : 'grid-flow-col auto-cols-[58vw] sm:auto-cols-[168px] overflow-x-auto snap-x snap-mandatory sm:snap-none no-scrollbar'}`}>
                {(all ? order : order.slice(0, first)).map(id => (
                  <Card key={id} cover={cover} style={id} name={styleName(ready!.plan, id)} custom={choice.custom?.[id]} on={id === picked} first={id === picked} onPick={pick} />
                ))}
              </div>
              {ready.remaking && <p role="status" className="-mt-3 flex items-center gap-2 text-[12px] text-white/70"><Spinner />{REMAKING}</p>}
              {order.length > 0 && ready.more && !ready.remaking && painted && <p role="status" className="-mt-3 flex items-center gap-2 text-[12px] text-white/60"><Spinner />More covers are being painted…</p>}
              {!order.length && <p role="status" className="text-sm text-white/75 leading-relaxed">{ready.more ? 'Designing covers for this clip…' : noCovers(ready)}</p>}

              <div className="grid gap-5 lg:grid-cols-[1.2fr_1fr]">
                <div ref={words} className="flex flex-col gap-2.5">
                  <h3 className="text-[13px] font-semibold">Words on the cover</h3>
                  {fields.map((f: TextField) => (
                    <label key={f} className="grid grid-cols-[96px_1fr] items-center gap-2 text-[12px] text-white/60">
                      {TEXT_FIELDS[f]}
                      <input value={texts[f]} maxLength={MAX_TEXT} onChange={e => change({ texts: { ...choice.texts, [f]: e.target.value } })}
                        className="h-10 min-w-0 px-3 rounded-lg text-base sm:text-sm text-white bg-white/5 outline-none focus:bg-white/10" style={{ border: `1px solid ${line}` }} />
                    </label>
                  ))}
                </div>
                {!painted && <div className="min-w-0 flex flex-col gap-4">
                  <div className="flex flex-col gap-2">
                    <h3 className="text-[13px] font-semibold flex items-center gap-2">Photo{ready.more && <span className="flex items-center gap-1.5 font-normal text-[12px] text-white/50"><Spinner />more coming</span>}</h3>
                    <div className="flex gap-2">
                      {photosOf(ready, choice.who).map((p, i) => (
                        <button key={p.url.split('?')[0]} type="button" aria-label={`Photo ${i + 1}`} aria-pressed={i === choice.photo} onClick={() => change({ photo: i })}
                          className="w-16 h-20 rounded-lg overflow-hidden bg-white/10" style={{ boxShadow: i === choice.photo ? '0 0 0 2px #c8ff00' : `0 0 0 1px ${line}` }}>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={p.url} crossOrigin="anonymous" alt="" className="w-full h-full object-cover object-top" />
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="flex flex-col gap-2 min-w-0">
                    <h3 className="text-[13px] font-semibold">Sticker, circle and arrow</h3>
                    <div className="flex gap-1.5 overflow-x-auto pb-2">
                      {['none', ...new Set([...ready.plan.stickers, ...STICKERS])].map(s => {
                        const on = s === (choice.sticker ?? (COVER_PICTURES ? ready.plan.stickers[0] : null) ?? 'none')
                        return (
                          <button key={s} type="button" aria-pressed={on} aria-label={s === 'none' ? 'No sticker' : s.replace('-', ' ')} onClick={() => change({ sticker: s })}
                            className="shrink-0 w-11 h-11 flex items-center justify-center rounded-lg text-[11px] font-semibold text-white/70 hover:bg-white/10" style={{ boxShadow: on ? 'inset 0 0 0 2px #c8ff00' : `inset 0 0 0 1px ${line}` }}>
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            {s === 'none' ? 'None' : <img src={stickerUrl(s)} alt="" loading="lazy" width={30} height={30} />}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                </div>}
              </div>
            </>
          )}
        </div>

        {(error || ready || doneCount > 1) && (
          <footer className="shrink-0 flex flex-wrap items-center justify-end gap-2 px-4 sm:px-5 py-3" style={{ borderTop: `1px solid ${line}` }}>
            {error ? <p role="alert" className="mr-auto text-[13px]" style={{ color: '#f87171' }}>{error}{!state && <button type="button" onClick={() => start(ids)} className="ml-2 underline">Try again</button>}</p>
              : sure ? <p className="mr-auto text-[12px] text-white/60">New covers take the place of these when they are ready, and your changes go. Press Make again to go on.</p>
              : ready?.changed && <p className="mr-auto text-[12px] text-white/60">The clip was trimmed since. Make again for new words and photos.</p>}
            {ready && <button type="button" disabled={!!busy || ready.more} onClick={again} className={quiet} style={{ border: `1px solid ${line}` }}>{busy === 'again' && <Spinner />}Make again</button>}
            {ready && onCustomize && <button type="button" disabled={!!busy} onClick={customize} className={quiet} style={{ border: `1px solid ${line}` }}>{busy === 'open' && <Spinner />}Customize</button>}
            {clips.length > 1 && doneCount > 1 && <button type="button" disabled={!!busy} onClick={saveAll} className={quiet} style={{ border: `1px solid ${line}` }}>{busy === 'all' && <Spinner />}Download all {doneCount}</button>}
            {ready && onVideo && videoReady?.(clip.id) && <button type="button" disabled={!!busy || !cover || !order.length} onClick={() => save(true)} className={quiet} style={{ border: `1px solid ${line}` }}>Cover + video</button>}
            {ready && <button type="button" disabled={!!busy || !cover || !order.length} onClick={() => save()} className="h-9 px-4 inline-flex items-center gap-2 rounded-lg text-[13px] font-bold text-black bg-[#c8ff00] hover:bg-[#d4ff3d] disabled:opacity-50">{busy === 'save' && <Spinner />}Download cover</button>}
          </footer>
        )}
      </div>
    </div>,
    document.body,
  )
}

/** The phone editor's Thumbnail button. `before`: save the clip first (its cut-out parts and length count) */
export function ThumbnailButton({ clip, before, className, style }: { clip: ThumbClip; before?: () => Promise<unknown>; className?: string; style?: React.CSSProperties }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const list = useMemo(() => [{ id: clip.id, title: clip.title }], [clip.id, clip.title])
  async function tap() {
    setBusy(true); setError(null)
    try {
      if ((await before?.()) === false) throw new Error('Couldn’t save your latest edits. Check your connection and try again.')
      setOpen(true)
    } catch (e) { setError(why(e)) } finally { setBusy(false) }
  }
  return (
    <>
      <button type="button" onClick={tap} disabled={busy} className={className} style={style}>{busy ? <Spinner /> : <ThumbnailIcon />}Make thumbnail</button>
      {error && <p role="alert" style={{ color: '#f87171', fontSize: 11, marginTop: 6 }}>{error}</p>}
      {open && <ThumbnailDialog clips={list} onClose={() => setOpen(false)} />}
    </>
  )
}
