'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Spinner } from '@/components/ui/spinner'
import { usePolling } from '@/lib/usePolling'
import { coverFile, drawCover, freeLayers, loadCover, stickerUrl } from '@/modules/thumbnail/draw'
import { FONT_LIST, type FontKind } from '@/modules/thumbnail/fontList'
import { listFont, loadFamilies, previewFonts, scriptOf } from '@/modules/thumbnail/fonts'
import { H, W, type Cover, type El } from '@/modules/thumbnail/pen'
import { designOf, fieldsOf, FRAME_MARK, FRAME_STRIP, FRAME_WHY, isDesign, LANGS, MAX_ITEMS, MAX_TEXT, mixedWhos, photosOf, readyWhos, STICKERS, styleName, styleOrder, TEXT_FIELDS, textsOf, whoKey, type Change, type CoverItem, type Custom, type Rows, type PersonFrames, type TextField, type ThumbChoice, type ThumbLang, type ThumbPerson, type ThumbReady, type ThumbState } from '@/modules/thumbnail/types'
import { HowItWorks } from './HowItWorks'
import { NOT_REMADE, REMAKING, api, BTN, Card, drawnFrom, EMPTY, fg, fileName, isCustom, keepChoice, makeThumbs, NoWords, readThumbs, saveFiles, styleOf, hasCovers, noCovers, ThumbnailIcon, why, type ThumbClip } from './shared'

// ── The editor's Thumbnail tool (user, 2026-12-08) ────────────────────────────
// The covers and every control are in the sidebar (CoverPanel); the picked cover shows in the Preview column, its
// fourth view "Thumbnail" (CoverStage, user 2026-12-09: the video stays in the middle), where everything on it can be dragged, sized, turned, recoloured and deleted, and text, photos, stickers, circles and
// arrows added. Nothing here uses the AI but Make thumbnail and Make again.

const NONE: Custom = { o: {}, items: [] }
const UNDO_MAX = 60
const newId = () => `x-${Math.random().toString(36).slice(2, 10)}`

/** A photo made small enough to keep (1400 px at most), its see-through parts kept */
async function smallPhoto(file: File): Promise<{ blob: Blob; ratio: number }> {
  const img = await createImageBitmap(file).catch(() => null)
  if (!img) throw new Error('This photo can’t be opened. Add a JPG, PNG or WebP.')
  const k = Math.min(1, 1400 / Math.max(img.width, img.height)), c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k))
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
  const ratio = c.height / c.width, as = (type: string) => new Promise<Blob | null>(r => c.toBlob(r, type, 0.9))
  // (Safari can't make WebP and gives a PNG, heavy for a photograph: a JPG then)
  let blob = await as('image/webp')
  if (blob?.type !== 'image/webp' && file.type === 'image/jpeg') blob = await as('image/jpeg')
  c.width = c.height = 0
  if (!blob) throw new Error('This photo can’t be opened. Try another one.')
  return { blob, ratio }
}

export function useCoverStudio({ clip, on, startOpen, before, makeWords }: {
  clip: ThumbClip
  /** The Thumbnail tool is the one open */
  on: boolean
  /** Shows the cover in the preview from the start (the clip board's Customize) */
  startOpen?: boolean
  /** Saves the clip first: its length and cut-out parts count */
  before: () => Promise<unknown>
  /** Makes the clip's captions (asks about their price itself) */
  makeWords: () => Promise<unknown>
}) {
  const [state, setState] = useState<ThumbState | null>(null)
  const [mine, setMine] = useState<ThumbChoice | null>(null)
  const [uploads, setUploads] = useState<Record<string, string>>({})
  const [cover, setCover] = useState<Cover | null>(null)
  /** The preview shows the cover (its Thumbnail view) */
  const [shown, setShown] = useState(!!startOpen)
  /** What is on the cover as drawn in the preview, the front one last (CoverStage) */
  const [els, setEls] = useState<El[]>([])
  const [sel, setSel] = useState<string | null>(null)
  /** Clicks on something on the cover, counted: the same one clicked again opens its tab again (CoverPanel) */
  const [taps, setTaps] = useState(0)
  const tap = useCallback((id: string | null) => { setSel(id); if (id) setTaps(n => n + 1) }, [])
  const [busy, setBusy] = useState<'make' | 'photo' | 'save' | 'first' | null>(null)
  // The cover the video starts with (spec 014 stage F): its picture when one is chosen
  const [firstFrame, setFirstFrame] = useState<string | null>(null)
  useEffect(() => {
    let on = true
    api<{ url: string | null }>(`/api/clips/${clip.id}/thumbnail/first-frame`).then(r => { if (on) setFirstFrame(r.url) }).catch(() => {})
    return () => { on = false }
  }, [clip.id])
  const [error, setError] = useState<string | null>(null)
  const [past, setPast] = useState<ThumbChoice[]>([])
  /** A language asked for after the covers were made, until its titles come (or don't) */
  const [wanted, setWanted] = useState<ThumbLang | null>(null)
  /** …and while it is being asked for */
  const [asking, setAsking] = useState<ThumbLang | null>(null)
  const [next, setNext] = useState<ThumbChoice[]>([])

  // (a photo just added: its link until the next reading brings it)
  const ready = useMemo(() => (state?.status === 'done' ? { ...state, uploads: { ...uploads, ...state.uploads } } : null), [state, uploads])
  const choice = mine ?? ready?.choice ?? EMPTY
  const style = ready ? styleOf(ready, choice) : 0
  const custom = choice.custom?.[style] ?? NONE
  const now = useRef({ ready, choice, style, custom })
  now.current = { ready, choice, style, custom }

  // The saved covers when the tool first opens (no AI)
  const asked = useRef(false)
  const load = useCallback(async () => {
    setError(null)
    try {
      const [s] = await readThumbs([clip.id])
      setState(s)
    } catch (e) { asked.current = false; setError(why(e)) }
  }, [clip.id])
  useEffect(() => { if (on && !asked.current) { asked.current = true; void load() } }, [on, load])
  const waiting = state?.status === 'queued' || state?.status === 'running' || (state?.status === 'done' && (state.more || !!state.lang?.pending || !!wanted || Object.values(state.picks ?? {}).some(p => p.status === 'making')))
  usePolling(async () => setState((await readThumbs([clip.id]))[0]), !!waiting)

  const drawn = ready && drawnFrom(clip.id, ready, choice)
  useEffect(() => {
    const { ready: r, choice: c } = now.current
    if (!on || !drawn || !r) return
    let off = false
    loadCover(r, c).then(x => { if (!off) setCover(x) }, e => { if (!off) setError(why(e)) })
    return () => { off = true }
  }, [drawn, on])
  useEffect(() => { if (!on) { setSel(null); freeLayers() } }, [on])
  // The other people's covers (the first cards show them; user, 2026-12-09: covers of different people and groups)
  const [others, setOthers] = useState<Record<string, Cover>>({})
  const whos = useMemo(() => (ready ? readyWhos(ready) : []), [ready])
  // (the first covers show these in turn: everyone's own cut-out is ready, but not all of them on the first covers)
  const mixed = useMemo(() => (ready ? mixedWhos(ready) : []), [ready])
  // (whose cover is the main one counts too: the one it was before is then one of the others)
  const othersFrom = ready && JSON.stringify([whos, choice.who ?? null, ...whos.map(w => drawnFrom(clip.id, ready, choice, w))])
  useEffect(() => {
    const { ready: r, choice: c } = now.current
    if (!on || !othersFrom || !r) return
    let off = false
    // (painted covers have their people in the picture: nobody else's to load)
    for (const w of r.plan.designs?.every(d => d.paint) ? [] : mixedWhos(r)) {
      if (w === (c.who ?? null)) continue
      loadCover(r, c, w).then(x => { if (!off) setOthers(o => ({ ...o, [w ?? '']: x })) }, () => {})
    }
    return () => { off = true }
  }, [othersFrom, on]) // eslint-disable-line react-hooks/exhaustive-deps
  const coverFor = (w: string | null) => (w === (choice.who ?? null) ? cover : others[w ?? ''] ?? null)

  // ── Changes, kept a moment after the last one ──
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const unsaved = useRef<ThumbChoice | null>(null)
  const flush = useCallback(() => {
    const c = unsaved.current
    if (!c) return
    unsaved.current = null
    keepChoice(clip.id, c, now.current.ready?.set).then(r => { if (!r.ok) throw new Error() }).catch(() => { unsaved.current ??= c; setError('Your cover’s last changes aren’t saved yet. Check your connection.') })
  }, [clip.id])
  useEffect(() => {
    window.addEventListener('pagehide', flush)
    return () => { window.removeEventListener('pagehide', flush); if (timer.current) clearTimeout(timer.current); flush() }
  }, [flush])
  const keep = useCallback((c: ThumbChoice) => {
    now.current.choice = c
    setMine(c); setError(null)
    unsaved.current = c
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(flush, 700)
  }, [flush])
  // One step of undo for a run of the same change (typing a word, a colour being dragged through)
  const last = useRef({ tag: '', at: 0 })
  const change = useCallback((c: Partial<ThumbChoice>, tag = '') => {
    const was = now.current.choice, t = Date.now()
    if (!tag || last.current.tag !== tag || t - last.current.at > 1200) setPast(p => [...p.slice(1 - UNDO_MAX), was])
    last.current = { tag, at: t }
    setNext([])
    keep({ ...was, ...c })
  }, [keep])
  const setCustom = useCallback((c: Custom, tag = '') => {
    const { choice: was, style: s } = now.current
    // (style too: the covers' order could otherwise move the changed one away)
    change({ style: s, custom: { ...was.custom, [s]: c } }, tag)
  }, [change])
  // (an added thing's or a style's own thing's changes: each takes what is its)
  const edit = useCallback((id: string, c: Partial<Change> | Partial<CoverItem>, tag = '') => {
    const { custom: was } = now.current
    setCustom(was.items.some(i => i.id === id) ? { ...was, items: was.items.map(i => (i.id === id ? { ...i, ...c as Partial<CoverItem> } : i)) } : { ...was, o: { ...was.o, [id]: { ...was.o[id], ...c as Partial<Change> } } }, tag && `${id}:${tag}`)
  }, [setCustom])
  const remove = useCallback((id: string) => {
    const { custom: was } = now.current
    setCustom(was.items.some(i => i.id === id) ? { ...was, items: was.items.filter(i => i.id !== id) } : { ...was, o: { ...was.o, [id]: { ...was.o[id], hide: true } } })
    setSel(null)
  }, [setCustom])
  const add = useCallback((it: Omit<CoverItem, 'id' | 'x' | 'y' | 'r'>) => {
    const { custom: was } = now.current
    if (was.items.length >= MAX_ITEMS) { setError(`A cover can have up to ${MAX_ITEMS} added things.`); return }
    const n = was.items.length % 5, item: CoverItem = { id: newId(), x: 540 + n * 30, y: 860 + n * 40, r: 0, ...it }
    setCustom({ ...was, items: [...was.items, item] })
    setShown(true); setSel(item.id)
  }, [setCustom])
  const step = (from: ThumbChoice[], setFrom: typeof setPast, setTo: typeof setPast) => {
    const to = from[from.length - 1]
    if (!to) return
    // (what is shown now goes on the other list: read before keep() changes it)
    const was = now.current.choice
    setFrom(from.slice(0, -1)); setTo(t => [...t, was]); last.current.tag = ''
    keep(to)
  }
  const undo = () => step(past, setPast, setNext), redo = () => step(next, setNext, setPast)

  // People picked in the People tab: cut out by the worker (a few seconds), then on the cover
  const [pending, setPending] = useState<string | null>(null)
  async function pickPeople(ids: string[]) {
    const who = whoKey(ids)
    setError(null)
    const p = ready?.picks?.[who]
    if (p?.status === 'done') { change({ who, photo: 0 }); return }
    // (the one talking alone: the covers' own photos)
    if (ids.length === 1 && ready?.people.find(x => x.id === ids[0])?.auto) { change({ who: null, photo: 0 }); return }
    setPending(who)
    try { setState(await api<ThumbState>(`/api/clips/${clip.id}/thumbnail/people`, { method: 'POST', body: JSON.stringify({ people: ids }) })) } catch (e) { setPending(null); setError(why(e)) }
  }
  useEffect(() => {
    const p = pending && ready?.picks?.[pending]
    if (!p || p.status === 'making') return
    if (p.status === 'done') change({ who: pending, photo: 0 })
    else setError('These people could not be cut out of the clip. Try other people.')
    setPending(null)
  }, [pending, ready]) // eslint-disable-line react-hooks/exhaustive-deps

  // Made again: the old covers stay, with their changes, until the first new one is there (user 2026-12-22)
  const shownSet = useRef<{ set: string; remaking: boolean } | null>(null)
  useEffect(() => {
    if (!ready) return
    const was = shownSet.current
    shownSet.current = { set: ready.set, remaking: !!ready.remaking }
    if (!was) return
    if (was.set !== ready.set) {
      unsaved.current = null; if (timer.current) clearTimeout(timer.current)
      setMine(null); setPast([]); setNext([]); setSel(null)
    } else if (was.remaking && !ready.remaking) setError(NOT_REMADE)
  }, [ready])

  /** More painted covers with these people, after the ones there (user 2026-12-21); `had`: how many there were */
  const [painting, setPainting] = useState<{ had: number } | null>(null)
  async function paintPeople(ids: string[]) {
    setError(null)
    const had = ready?.plan.designs?.length ?? 0
    try {
      setState(await api<ThumbState>(`/api/clips/${clip.id}/thumbnail/people`, { method: 'POST', body: JSON.stringify({ people: ids, paint: true }) }))
      setPainting({ had })
    } catch (e) { setError(why(e)) }
  }
  useEffect(() => {
    if (!painting || !ready || ready.more) return
    if ((ready.plan.designs?.length ?? 0) <= painting.had) setError('No good cover came out with these people this time. Try again, or pick other people.')
    setPainting(null)
  }, [painting, ready])

  async function start(opts: { again?: boolean; text?: Rows; lang?: ThumbLang } = {}) {
    setBusy('make'); setError(null)
    try {
      if (opts.again) flush()
      await before()
      const [s] = await makeThumbs([clip.id], opts.again, opts.text, opts.lang)
      // (words, places and additions belonged to the old covers)
      if (opts.again && s.status !== 'done') { setMine(null); setPast([]); setNext([]); setSel(null) }
      setState(s)
    } catch (e) { setError(why(e)) } finally { setBusy(null) }
  }
  /**
   * New titles in another language (user, 2026-12-10): the photos, people, style and changes stay. Words picked or
   * typed in the old one go, so the new ones show
   */
  async function setLang(l: ThumbLang) {
    setError(null); setAsking(l)
    if (Object.keys(now.current.choice.texts).length) change({ texts: {} })
    try {
      const st = await api<ThumbState>(`/api/clips/${clip.id}/thumbnail/language`, { method: 'POST', body: JSON.stringify({ lang: l }) })
      // (watched from here on: the answer says it is being written)
      setState(st); setWanted(l)
    } catch (e) { setError(why(e)) } finally { setAsking(null) }
  }
  // (asked for and no longer being written: there, or it failed)
  useEffect(() => {
    if (!wanted || ready?.lang?.pending) return
    if (ready && ready.lang?.now !== wanted) setError(`The titles couldn’t be changed to ${LANG_NAME[wanted]}. Try again.`)
    setWanted(null)
  }, [ready, wanted])
  /** No captions: made in the editor, as its Captions tool does, then the covers */
  async function captionsFirst() {
    await before()
    await makeWords()
    setState((await makeThumbs([clip.id]))[0])
  }
  async function addPhotos(files: File[]) {
    if (!now.current.ready) return
    setBusy('photo'); setError(null)
    try {
      for (const f of files.filter(x => x.type.startsWith('image/')).slice(0, 5)) {
        const { blob, ratio } = await smallPhoto(f)
        const { key, url } = await api<{ key: string; url: string }>(`/api/clips/${clip.id}/thumbnail`, { method: 'POST', headers: { 'Content-Type': blob.type }, body: blob })
        setUploads(u => ({ ...u, [key]: url }))
        add({ type: 'photo', key, ratio, size: ratio > 1.2 ? 380 : 520, shape: 'square' })
      }
    } catch (e) { setError(why(e)) } finally { setBusy(null) }
  }
  async function download() {
    if (!cover) return
    setBusy('save'); setError(null)
    try { await saveFiles([new File([await coverFile(cover, style, custom)], fileName(clip.title), { type: 'image/jpeg' })]) } catch (e) { setError(why(e)) } finally { setBusy(null) }
  }
  /** Start the video with the selected cover (the finished one, title and all), or not */
  async function startWith(on: boolean) {
    if (on && !cover) return
    setBusy('first'); setError(null)
    try {
      const r = on
        ? await api<{ url: string | null }>(`/api/clips/${clip.id}/thumbnail/first-frame`, { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: await coverFile(cover!, style, custom) })
        : await api<{ url: string | null }>(`/api/clips/${clip.id}/thumbnail/first-frame`, { method: 'DELETE' })
      setFirstFrame(r.url)
    } catch (e) { setError(why(e)) } finally { setBusy(null) }
  }
  /** The style as it came, its changes and additions gone (Undo brings them back) */
  function original() {
    const { [style]: _, ...rest } = choice.custom ?? {}
    change({ custom: rest }); setSel(null)
  }
  return {
    state, ready, choice, style, custom, cover, coverFor, whos, mixed, pickPeople, paintPeople, painting: !!painting, pending, shown, setShown, open: shown && !!ready && hasCovers(ready), els, setEls, sel, setSel, taps, tap, busy, error, change, setCustom, edit, remove, add, undo, redo, canUndo: past.length > 0, canRedo: next.length > 0,
    start, captionsFirst, addPhotos, download, original, retry: load, title: clip.title, wanted: asking ?? wanted, setLang, firstFrame, startWith,
  }
}
export type CoverStudio = ReturnType<typeof useCoverStudio>

const NAMES: Record<string, string> = { person: 'Person', sticker: 'Sticker', ring: 'Circle', arrow: 'Arrow', logo: 'Logo', quote: 'Quote mark', panel: 'White panel', bubble: 'Speech bubble', photo: 'Photo', text: 'Text' }
const nameOf = (e: Pick<El, 'id' | 'kind'>) => (e.id in TEXT_FIELDS ? TEXT_FIELDS[e.id as TextField] : NAMES[e.id.replace(/\d+$/, '')] ?? NAMES[e.kind] ?? 'Shape')

/** Every thing on the cover as it would be drawn with `custom` (nothing shown) */
function elementsOf(cover: Cover, style: number, custom: Custom): El[] {
  return drawCover(document.createElement('canvas'), cover, style, 54, custom)
}

// ── The cover in the preview ──────────────────────────────────────────────────
type Drag = { id: string; mode: 'move' | 'size' | 'turn'; px: number; py: number; el: El; moved: boolean }

/** The picked cover, filling the preview card it is laid over (9:16, as the cover): drag, size and turn what is on it */
export function CoverStage({ s }: { s: CoverStudio }) {
  const { cover, style, custom, sel, setSel, setEls } = s
  const area = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [height, setHeight] = useState(0)
  const [els, setLocalEls] = useState<El[]>([])
  /** While dragging: the change so far, kept (one undo step) when let go */
  const [live, setLive] = useState<Custom | null>(null)
  const [guide, setGuide] = useState<{ x: boolean; y: boolean }>({ x: false, y: false })
  const drag = useRef<Drag | null>(null)
  const shown = live ?? custom
  const k = height / H

  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    const fit = () => setHeight(Math.max(100, Math.floor(Math.min(el.clientHeight, el.clientWidth * 16 / 9))))
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  useEffect(() => {
    if (!cover || !height) return
    const f = requestAnimationFrame(() => {
      if (!canvas.current) return
      const all = drawCover(canvas.current, cover, style, Math.min(W, Math.round(height * 9 / 16 * Math.min(2, window.devicePixelRatio || 1))), shown)
      setLocalEls(all)
      // (the sidebar's controls follow what is on the cover: not on every frame of a drag)
      if (!live) setEls(all)
    })
    return () => cancelAnimationFrame(f)
  }, [cover, style, shown, height, live, setEls])
  const picked = els.find(e => e.id === sel && !e.hidden) ?? null

  /** A pointer's place on the cover, in its own units */
  const at = (e: { clientX: number; clientY: number }) => { const r = canvas.current!.getBoundingClientRect(); return { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k } }
  const inside = (e: El, x: number, y: number) => {
    const dx = x - e.cx, dy = y - e.cy, c = Math.cos(-e.r), n = Math.sin(-e.r), room = 12
    return Math.abs(dx * c - dy * n) <= e.w * e.s / 2 + room && Math.abs(dx * n + dy * c) <= e.h * e.s / 2 + room
  }
  function grab(e: React.PointerEvent, mode: Drag['mode'], el: El) {
    const p = at(e)
    drag.current = { id: el.id, mode, px: p.x, py: p.y, el, moved: false }
    area.current?.setPointerCapture(e.pointerId)
  }
  function down(e: React.PointerEvent) {
    if (e.button !== 0 || !cover) return
    const p = at(e), hit = [...els].reverse().filter(x => !x.hidden && inside(x, p.x, p.y))
    // The picked one keeps being the one dragged where things overlap; else the front one
    const el = hit.find(x => x.id === sel) ?? hit[0]
    s.tap(el?.id ?? null)
    if (el) grab(e, 'move', el)
  }
  function move(e: React.PointerEvent) {
    const d = drag.current
    if (!d) return
    const p = at(e), { el } = d
    if (!d.moved && Math.hypot(p.x - d.px, p.y - d.py) * k < 3) return
    d.moved = true
    let c: { x?: number; y?: number; s?: number; r?: number }
    if (d.mode === 'move') {
      let x = el.cx + p.x - d.px, y = el.cy + p.y - d.py
      // It catches on the cover's middle (Alt: not)
      const snap = { x: !e.altKey && Math.abs(x - W / 2) < 12, y: !e.altKey && Math.abs(y - H / 2) < 12 }
      if (snap.x) x = W / 2
      if (snap.y) y = H / 2
      setGuide(snap)
      c = { x, y }
    } else if (d.mode === 'size') c = { s: Math.max(.05, Math.hypot(p.x - el.cx, p.y - el.cy) / Math.max(1, Math.hypot(d.px - el.cx, d.py - el.cy))) }
    else {
      let r = el.r + Math.atan2(p.y - el.cy, p.x - el.cx) - Math.atan2(d.py - el.cy, d.px - el.cx)
      r = Math.atan2(Math.sin(r), Math.cos(r))
      const q = Math.PI / 4, near = Math.round(r / q) * q
      c = { r: !e.altKey && Math.abs(r - near) < .05 ? near : r }
    }
    setLive(moveTo(custom, el, c))
  }
  function up() {
    const d = drag.current
    drag.current = null
    setGuide({ x: false, y: false })
    if (d?.moved && live) s.setCustom(live)
    setLive(null)
  }

  // Keys: Ctrl+Z / Ctrl+Y are the cover's while the Thumbnail tool is open; Delete, the arrows and Esc while something
  // on it is picked. Every other key stays the editor's (Space still plays the clip)
  const keys = useRef<(e: KeyboardEvent) => void>(() => {})
  keys.current = e => {
    const t = e.target as HTMLElement | null
    if (t?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="alertdialog"]') || document.querySelector('[role="alertdialog"]')) return
    const mod = e.ctrlKey || e.metaKey, key = e.key.toLowerCase()
    const take = () => { e.preventDefault(); e.stopPropagation() }
    if (mod && key === 'z') { take(); if (e.shiftKey) s.redo(); else s.undo(); return }
    if (mod && key === 'y') { take(); s.redo(); return }
    if (!picked || mod) return
    if (e.key === 'Escape') { take(); setSel(null); return }
    if (e.key === 'Delete' || e.key === 'Backspace') { take(); s.remove(picked.id); return }
    const by = e.shiftKey ? 50 : 5, go = ({ ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: [0, -by], ArrowDown: [0, by] } as Record<string, [number, number]>)[e.key]
    if (go) { take(); s.setCustom(moveTo(custom, picked, { x: picked.cx + go[0], y: picked.cy + go[1] }), `${picked.id}:keys`) }
  }
  useEffect(() => {
    const f = (e: KeyboardEvent) => keys.current(e)
    window.addEventListener('keydown', f, true)
    return () => window.removeEventListener('keydown', f, true)
  }, [])

  return (
    <div ref={area} className="absolute inset-0 flex items-start justify-center" style={{ touchAction: 'none' }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.stopPropagation() } }}
      onDrop={e => { if (e.dataTransfer.files.length) { e.preventDefault(); e.stopPropagation(); void s.addPhotos([...e.dataTransfer.files]) } }}>
      <div className="relative" style={{ width: height * 9 / 16, height }}>
        <canvas ref={canvas} aria-label="Your cover: click anything on it to move, size or turn it" className="block w-full h-full rounded-[10px]" style={{ background: '#0b0b0d', cursor: 'move', boxShadow: '0 4px 24px rgba(0,0,0,0.6)' }} />
        {!cover && <span className="absolute inset-0 flex items-center justify-center"><Spinner /></span>}
        {live && (
          <>
            {/* What Instagram's grid shows of it */}
            {[240, 1680].map(y => <span key={y} className="absolute left-0 right-0 pointer-events-none" style={{ top: y * k, borderTop: '1px dashed rgba(255,255,255,0.5)' }} />)}
            {guide.x && <span className="absolute top-0 bottom-0 pointer-events-none" style={{ left: '50%', borderLeft: '1px solid #c8ff00' }} />}
            {guide.y && <span className="absolute left-0 right-0 pointer-events-none" style={{ top: '50%', borderTop: '1px solid #c8ff00' }} />}
          </>
        )}
        {picked && (
          <div className="absolute pointer-events-none" style={{
            left: picked.cx * k, top: picked.cy * k, width: picked.w * picked.s * k, height: picked.h * picked.s * k,
            transform: `translate(-50%, -50%) rotate(${picked.r}rad)`, outline: '2px solid #c8ff00', outlineOffset: 2, borderRadius: 2,
          }}>
            {([[0, 0, 'nwse'], [1, 0, 'nesw'], [0, 1, 'nesw'], [1, 1, 'nwse']] as const).map(([x, y, cur]) => (
              <span key={`${x}${y}`} aria-hidden="true" className="absolute pointer-events-auto w-3 h-3 rounded-full bg-white" style={{ left: `${x * 100}%`, top: `${y * 100}%`, transform: `translate(${x ? 0 : -100}%, ${y ? 0 : -100}%)`, border: '2px solid #0c0c0e', boxShadow: '0 0 0 2px #c8ff00', cursor: `${cur}-resize` }}
                onPointerDown={e => { e.stopPropagation(); grab(e, 'size', picked) }} />
            ))}
            <span aria-hidden="true" title="Turn" className="absolute pointer-events-auto w-5 h-5 rounded-full bg-[#c8ff00] flex items-center justify-center text-black text-[12px] leading-none" style={{ left: '50%', top: picked.cy - picked.h * picked.s / 2 < 70 ? 'calc(100% + 10px)' : -30, transform: 'translateX(-50%)', cursor: 'grab' }}
              onPointerDown={e => { e.stopPropagation(); grab(e, 'turn', picked) }}>↻</span>
          </div>
        )}
      </div>
    </div>
  )
}

/** The preview's Thumbnail view before the covers are made: where the cover will be */
export function CoverWaiting({ s }: { s: CoverStudio }) {
  const st = s.state?.status
  const text = s.ready && !hasCovers(s.ready) ? noCovers(s.ready) : st === 'queued' || st === 'running' ? 'Making your covers…' : st === 'no_words' ? 'This clip needs captions first: see the sidebar.' : st === 'unavailable' ? 'Thumbnails are being set up.' : 'Your cover will show here. Press Make thumbnail in the sidebar.'
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-5 text-center rounded-[10px]" style={{ background: '#0b0b0d', border: '1px dashed rgba(255,255,255,0.18)' }}>
      {st === 'queued' || st === 'running' ? <Spinner /> : <span style={{ color: '#c8ff00' }}><ThumbnailIcon size={26} /></span>}
      <p className="text-[12px] leading-relaxed" style={{ color: 'rgba(255,255,255,0.7)' }}>{text}</p>
    </div>
  )
}

/** `el` put somewhere else, sized (times what it was) or turned */
function moveTo(was: Custom, el: El, c: { x?: number; y?: number; s?: number; r?: number }): Custom {
  if (el.item) return { ...was, items: was.items.map(i => (i.id === el.id ? { ...i, x: c.x ?? i.x, y: c.y ?? i.y, r: c.r ?? i.r, size: Math.min(3000, Math.max(20, el.item!.size * (c.s ?? 1))) } : i)) }
  const o = was.o[el.id] ?? {}
  // (dx, dy count from where the style puts it: el is where it is now)
  return { ...was, o: { ...was.o, [el.id]: {
    ...o, ...(c.x !== undefined ? { dx: (o.dx ?? 0) + c.x - el.cx } : {}), ...(c.y !== undefined ? { dy: (o.dy ?? 0) + c.y - el.cy } : {}),
    ...(c.s !== undefined ? { s: Math.min(8, Math.max(.1, el.s * c.s)) } : {}), ...(c.r !== undefined ? { r: c.r } : {}),
  } } }
}

/** A 24-unit line icon, drawn in the text colour */
const Icon = ({ d }: { d: string }) => <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true"><path d={d} stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
const TOOL = 'w-8 h-full inline-flex items-center justify-center rounded-md transition-colors hover:bg-[rgb(var(--ed-fg)/0.12)] disabled:opacity-35 disabled:hover:bg-transparent'

const SWATCHES = ['#ffffff', '#000000', '#ffd60a', '#ff1c1c', '#c8ff00', '#1fd6ff']
/** `quiet`: its name for screen readers only (the row says it). `off`: whether None is the one on (else: no colour) */
function Colour({ label, value, none, off = !value, quiet, onPick }: { label: string; value: string | null | undefined; none?: boolean; off?: boolean; quiet?: boolean; onPick: (c: string | null) => void }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1 text-[11px]" style={{ color: fg(0.6) }}>
      {!quiet && label}
      {none && <button type="button" aria-label={`${label}: none`} aria-pressed={off} onClick={() => onPick(null)} className="w-5 h-5 rounded-full text-[10px]" style={{ border: `1px solid ${fg(0.3)}`, boxShadow: off ? '0 0 0 2px #c8ff00' : undefined }}>⊘</button>}
      {SWATCHES.map(c => <button key={c} type="button" aria-label={`${label} ${c}`} aria-pressed={value === c} onClick={() => onPick(c)} className="w-5 h-5 rounded-full" style={{ background: c, border: `1px solid ${fg(0.3)}`, boxShadow: value === c ? '0 0 0 2px #c8ff00' : undefined }} />)}
      <input type="color" aria-label={`${label}: any colour`} value={value ?? '#ffffff'} onChange={e => onPick(e.target.value)} className="w-6 h-6 p-0 bg-transparent cursor-pointer" />
    </span>
  )
}

/**
 * What can be done with the picked thing, in the tab it belongs to (tabOf). `bare`: under a title line's own box in
 * the Title tab, so no name, no second box for its words and no frame of its own
 */
function PickedBar({ s, el, onOrder, bare }: { s: CoverStudio; el: El; onOrder: (front: boolean) => void; bare?: boolean }) {
  const it = el.item, field = !it && el.id in TEXT_FIELDS ? el.id as TextField : null
  const texts = s.ready ? textsOf(s.ready.plan, s.choice, s.ready.brand) : null
  const input = 'h-8 px-2.5 rounded-lg text-[13px] outline-none', box = { background: fg(0.06), border: `1px solid ${fg(0.14)}`, color: 'var(--ed-text)' }
  const bar = `${BTN} h-8 px-2.5 text-[12px]`
  return (
    <div data-picked className="flex flex-wrap items-center gap-2 p-3 rounded-xl" style={bare ? { background: 'rgba(200,255,0,0.05)', border: '1px solid rgba(200,255,0,0.25)' } : { background: fg(0.05), border: '1px solid rgba(200,255,0,0.35)' }}>
      {bare && <span className="w-full text-[11.5px]" style={{ color: fg(0.6) }}>Changing <b style={{ color: '#c8ff00' }}>{nameOf(el)}</b></span>}
      {!bare && <span className="w-full flex items-center gap-2 text-[12px] font-semibold">{nameOf(el)}<button type="button" onClick={() => s.setSel(null)} aria-label="Let go of it" className="ml-auto text-[14px] leading-none" style={{ color: fg(0.5) }}>×</button></span>}
      {!bare && field && texts && <input aria-label="Words" value={texts[field]} maxLength={MAX_TEXT} onChange={e => s.change({ texts: { ...s.choice.texts, [field]: e.target.value } }, `text:${field}`)} className={`${input} w-full`} style={box} />}
      {it?.type === 'text' && (
        <>
          <textarea aria-label="Text" rows={2} autoFocus value={it.text ?? ''} maxLength={200} onChange={e => s.edit(it.id, { text: e.target.value }, 'text')} className={`${input} w-full h-auto py-1.5 resize-y`} style={box} />
          <select aria-label="Font" value={it.font ?? 'heavy'} onChange={e => s.edit(it.id, { font: e.target.value as CoverItem['font'] })} className={input} style={{ ...box, colorScheme: 'dark light' }}>
            <option value="heavy">Heavy</option><option value="sans">Clean</option><option value="serif">Serif</option><option value="round">Round</option>
          </select>
        </>
      )}
      {(field || it?.type === 'text' || el.kind === 'ring' || el.kind === 'arrow') && <Colour label="Colour" value={it ? it.color ?? '#ffffff' : s.custom.o[el.id]?.color} onPick={c => s.edit(el.id, { color: c ?? undefined }, 'color')} />}
      {it && it.type !== 'sticker' && <Colour label={it.type === 'photo' ? 'Frame' : 'Outline'} none value={it.outline} onPick={c => s.edit(it.id, { outline: c }, 'outline')} />}
      {it?.type === 'text' && <Colour label="Behind" none value={it.bg} onPick={c => s.edit(it.id, { bg: c }, 'bg')} />}
      {it?.type === 'photo' && (['square', 'round', 'circle'] as const).map(x => <button key={x} type="button" aria-pressed={(it.shape ?? 'square') === x} onClick={() => s.edit(it.id, { shape: x })} className={bar} style={{ boxShadow: (it.shape ?? 'square') === x ? 'inset 0 0 0 1.5px #c8ff00' : undefined }}>{{ square: 'Square', round: 'Rounded', circle: 'Circle' }[x]}</button>)}
      <button type="button" className={bar} onClick={() => onOrder(true)}>To front</button>
      <button type="button" className={bar} onClick={() => onOrder(false)}>To back</button>
      <button type="button" className={bar} style={{ color: '#f87171' }} onClick={() => s.remove(el.id)}>Delete</button>
    </div>
  )
}

/** Buttons of which one is on */
function Segs<T extends string>({ label, value, list, onPick }: { label: string; value: T | undefined; list: Array<[T, React.ReactNode]>; onPick: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="flex p-0.5 rounded-lg" style={{ background: fg(0.06) }}>
      {list.map(([v, name]) => (
        <button key={v} type="button" aria-pressed={value === v} onClick={() => onPick(v)} className="flex-1 min-w-0 h-7 px-1.5 rounded-md text-[11.5px] font-semibold truncate"
          style={value === v ? { background: '#c8ff00', color: '#000', fontWeight: 700 } : { color: fg(0.6) }}>{name}</button>
      ))}
    </div>
  )
}
/** A slider with its value beside it */
function Slide({ label, value, min, max, step = 1, shown, onSlide }: { label: string; value: number; min: number; max: number; step?: number; shown: string; onSlide: (v: number) => void }) {
  return (
    <span className="flex items-center gap-2">
      <input type="range" aria-label={label} min={min} max={max} step={step} value={value} onChange={e => onSlide(Number(e.target.value))} className="flex-1 min-w-0 accent-[#c8ff00] cursor-pointer" />
      <span className="w-11 text-right text-[11px] tabular-nums" style={{ color: fg(0.7) }}>{shown}</span>
    </span>
  )
}
const KINDS: Array<[FontKind, string]> = [['display', 'Bold & display'], ['sans', 'Clean'], ['serif', 'Serif'], ['hand', 'Handwritten']]
const FACE_NAMES: Record<string, string> = { heavy: 'Heavy', sans: 'Clean', serif: 'Serif', round: 'Round' }

/**
 * A line's font, from every font that has its letters (fontList.ts: user, 2026-12-10), each shown in itself, a search on
 * top. "The style's font" takes the line's own off
 */
function FontMenu({ s, el, value, onPick }: { s: CoverStudio; el: El; value: string | undefined; onPick: (f: string | undefined) => void }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [loading, setLoading] = useState<string | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const text = (s.ready ? textsOf(s.ready.plan, s.choice, s.ready.brand)[el.id as TextField] : '') || ''
  const script = scriptOf(text)
  const fonts = useMemo(() => FONT_LIST.filter(f => f.scripts.includes(script)), [script])
  useEffect(() => {
    if (!open) return
    previewFonts(fonts.map(f => f.name))
    const out = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false) } }
    document.addEventListener('pointerdown', out)
    document.addEventListener('keydown', esc, true)
    return () => { document.removeEventListener('pointerdown', out); document.removeEventListener('keydown', esc, true) }
  }, [open, fonts])
  const now = value ? listFont(value) : undefined
  // (shown in itself: the line's own words for a script other than English, else the font's name)
  const sample = (n: string) => (script === 'en' ? n : [...text].slice(0, 16).join('') || n)
  async function choose(n: string | undefined) {
    if (n) { setLoading(n); await loadFamilies([n], [text]); setLoading(null) }
    onPick(n); setOpen(false); setQ('')
  }
  const found = q.trim() ? fonts.filter(f => f.name.toLowerCase().includes(q.trim().toLowerCase())) : fonts
  const item = 'w-full text-left px-2 py-1.5 rounded-md flex items-center gap-2 hover:bg-[rgb(var(--ed-fg)/0.08)]'
  return (
    <div ref={box} className="relative min-w-0">
      <button type="button" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(o => !o)}
        className="w-full h-9 px-2.5 flex items-center gap-2 rounded-lg text-left" style={{ background: fg(0.06), border: `1px solid ${open ? '#c8ff00' : fg(0.14)}` }}>
        <span className="flex-1 min-w-0 truncate text-[14px]" style={now ? { fontFamily: `"${now.name}"`, fontWeight: now.weight } : { fontWeight: 600 }}>
          {now ? now.name : value ? FACE_NAMES[value] ?? 'The style’s font' : 'The style’s font'}
        </span>
        <span className="shrink-0 text-[10px]" style={{ color: fg(0.6) }}>{open ? '▲' : '▼'}</span>
      </button>
      {open && (
        <div className="absolute left-0 right-0 top-[calc(100%+4px)] z-30 rounded-lg flex flex-col overflow-hidden" style={{ background: 'var(--ed-panel, #101012)', border: `1px solid ${fg(0.16)}`, boxShadow: '0 12px 28px rgba(0,0,0,0.55)' }}>
          <div className="p-1.5" style={{ borderBottom: `1px solid ${fg(0.08)}` }}>
            <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder={`Search ${fonts.length} fonts`} aria-label="Search fonts"
              className="w-full h-8 px-2.5 rounded-md text-[12.5px] outline-none" style={{ background: fg(0.06), border: `1px solid ${fg(0.12)}`, color: 'var(--ed-text)' }} />
          </div>
          <div role="listbox" aria-label="Fonts" className="max-h-[320px] overflow-y-auto p-1">
            {!q.trim() && (
              <button type="button" role="option" aria-selected={!value} className={item} onClick={() => void choose(undefined)}>
                <span className="flex-1 text-[13px] font-semibold">The style’s font</span>{!value && <span style={{ color: '#c8ff00' }}>✓</span>}
              </button>
            )}
            {KINDS.map(([kind, title]) => {
              const list = found.filter(f => f.kind === kind)
              if (!list.length) return null
              return (
                <div key={kind} className="pt-1">
                  <p className="px-2 pt-1 pb-0.5 text-[10.5px] font-bold uppercase tracking-wide" style={{ color: fg(0.45) }}>{title}</p>
                  {list.map(f => (
                    <button key={f.name} type="button" role="option" aria-selected={value === f.name} className={item} onClick={() => void choose(f.name)} style={value === f.name ? { background: 'rgba(200,255,0,0.08)' } : undefined}>
                      <span className="flex-1 min-w-0">
                        <span className="block truncate text-[17px] leading-tight" style={{ fontFamily: `"${f.name}"`, fontWeight: f.weight }}>{sample(f.name)}</span>
                        {script !== 'en' && <span className="block text-[10.5px]" style={{ color: fg(0.5) }}>{f.name}</span>}
                      </span>
                      {loading === f.name ? <Spinner /> : value === f.name && <span style={{ color: '#c8ff00' }}>✓</span>}
                    </button>
                  ))}
                </div>
              )
            })}
            {!found.length && <p className="px-2 py-3 text-[12px] text-center" style={{ color: fg(0.55) }}>No font called “{q.trim()}”.</p>}
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * Everything about one of the title's lines (user, 2026-12-10: every option, in one place under the lines, for the line
 * picked): font, letters, size, turn, colour (a fade too), outline, shadow, a box behind, see-through, where it is
 */
function LineStyle({ s, el, onOrder }: { s: CoverStudio; el: El; onOrder: (front: boolean) => void }) {
  const ch: Change = s.custom.o[el.id] ?? {}
  const set = (c: Partial<Change>, tag: string) => s.edit(el.id, c, tag)
  const deg = Math.round((ch.r ?? el.r) * 180 / Math.PI)
  // (not chosen yet: what the style shows, so one is always lit; a script without capitals: As typed)
  const t = el.text ?? '', caps = ch.caps ?? (t !== t.toLowerCase() && t === t.toUpperCase() ? 'upper' : t !== t.toUpperCase() && t === t.toLowerCase() ? 'lower' : 'as')
  const row = 'grid grid-cols-[62px_1fr] items-center gap-x-2 gap-y-1', name = 'text-[11px] font-semibold', quiet = { color: fg(0.6) }
  const bar = `${BTN} h-8 px-2.5 text-[12px]`, edge = { border: `1px solid ${fg(0.12)}` }
  const reset = () => { const { [el.id]: _, ...rest } = s.custom.o; s.setCustom({ ...s.custom, o: rest }) }
  return (
    <div data-picked className="flex flex-col gap-3 p-3 rounded-xl" style={{ background: 'rgba(200,255,0,0.04)', border: '1px solid rgba(200,255,0,0.25)' }}>
      <span className="flex items-center gap-2 text-[11.5px]" style={quiet}>
        Changing <b style={{ color: '#c8ff00' }}>{nameOf(el)}</b>
        {Object.keys(ch).some(k => k !== 'z') && <button type="button" onClick={reset} title="This line as the style made it (Undo brings your changes back)" className="ml-auto text-[11px] font-semibold underline-offset-2 hover:underline" style={{ color: fg(0.75) }}>Reset line</button>}
      </span>

      <div className={row}><span className={name} style={quiet}>Font</span><FontMenu s={s} el={el} value={ch.font} onPick={v => set({ font: v }, 'font')} /></div>
      <div className={row}><span className={name} style={quiet}>Letters</span>
        <Segs label="Letters" value={caps} list={[['upper', 'ABC'], ['lower', 'abc'], ['as', 'As typed']]} onPick={v => set({ caps: v }, 'caps')} /></div>
      <div className={row}><span className={name} style={quiet}>Size</span>
        <Slide label="Size" min={30} max={300} step={5} value={Math.round((ch.s ?? 1) * 100)} shown={`${Math.round((ch.s ?? 1) * 100)}%`} onSlide={v => set({ s: v / 100 }, 'size')} /></div>
      <div className={row}><span className={name} style={quiet}>Turn</span>
        <Slide label="Turn" min={-180} max={180} value={deg} shown={`${deg}°`} onSlide={v => set({ r: Math.abs(v) < 2 ? 0 : v * Math.PI / 180 }, 'turn')} /></div>

      <div className={row}><span className={name} style={quiet}>Colour</span><Colour label="Colour" quiet value={ch.color} onPick={c => set({ color: c ?? undefined }, 'color')} /></div>
      <div className={row}><span className={name} style={quiet} title="The letters fade from Colour at the top to this at the bottom">Fade to</span>
        <Colour label="Fade to" quiet none value={ch.color2} onPick={c => set({ color2: c ?? undefined }, 'color2')} /></div>

      <div className={row}><span className={name} style={quiet}>Outline</span>
        <Colour label="Outline" quiet none off={ch.outline === null} value={ch.outline ?? undefined} onPick={c => set({ outline: c }, 'outline')} />
        {ch.outline !== null && <><span /><Slide label="Outline thickness" min={0} max={60} value={ch.outlineW ?? 20} shown={`${ch.outlineW ?? 20}`} onSlide={v => set({ outlineW: v }, 'outlineW')} /></>}
      </div>

      <div className={row}><span className={name} style={quiet}>Shadow</span>
        <Segs label="Shadow" value={ch.shadow} list={[['none', 'None'], ['soft', 'Soft'], ['hard', 'Hard'], ['glow', 'Glow']]} onPick={v => set({ shadow: v }, 'shadow')} />
        {ch.shadow && ch.shadow !== 'none' && <><span /><Colour label="Shadow colour" quiet value={ch.shadowColor ?? (ch.shadow === 'glow' ? '#c8ff00' : '#000000')} onPick={c => set({ shadowColor: c ?? undefined }, 'shadowColor')} /></>}
      </div>

      <div className={row}><span className={name} style={quiet}>Box behind</span><Colour label="Box behind" quiet none value={ch.bg ?? null} onPick={c => set({ bg: c }, 'bg')} /></div>
      <div className={row}><span className={name} style={quiet}>See-through</span>
        <Slide label="See-through" min={10} max={100} step={5} value={Math.round((ch.alpha ?? 1) * 100)} shown={`${Math.round((ch.alpha ?? 1) * 100)}%`} onSlide={v => set({ alpha: v >= 100 ? undefined : v / 100 }, 'alpha')} /></div>

      <div className="flex flex-wrap gap-1.5 pt-1" style={{ borderTop: `1px solid ${fg(0.08)}` }}>
        <button type="button" className={bar} style={edge} title="In the middle, left to right" onClick={() => set({ dx: (ch.dx ?? 0) + W / 2 - el.cx }, 'centre')}>Centre</button>
        <button type="button" className={bar} style={edge} onClick={() => onOrder(true)}>To front</button>
        <button type="button" className={bar} style={edge} onClick={() => onOrder(false)}>To back</button>
        <button type="button" className={`${bar} ml-auto`} style={{ ...edge, color: '#f87171' }} onClick={() => s.remove(el.id)}>Delete</button>
      </div>
    </div>
  )
}

// ── The sidebar ───────────────────────────────────────────────────────────────
type Tab = 'styles' | 'title' | 'people' | 'add'
// (user, 2026-12-09: Words is Title, People to choose who is on the cover; no Photo tab: who is on it is People's, and
// stickers are in Add)
const TABS: Array<[Tab, string]> = [['styles', 'Styles'], ['title', 'Title'], ['people', 'People'], ['add', 'Add']]
/**
 * The tab a thing picked on the cover opens, its options there and nowhere else (user, 2026-12-10): any text (the
 * title's lines and text boxes added) Title, the person People, the rest (stickers, photos, circles, arrows, logo,
 * panels) Add. Styles shows only the covers
 */
const tabOf = (e: El): Tab => (e.kind === 'text' || e.item?.type === 'text' ? 'title' : e.id === 'person' ? 'people' : 'add')

export function CoverPanel({ s }: { s: CoverStudio }) {
  const { ready, state, choice, style, custom, cover } = s
  const [tab, setTab] = useState<Tab>('styles')
  const [sure, setSure] = useState(false)
  /** The language to make the covers in (before the first Make thumbnail) */
  const [picked1, setFirst] = useState<ThumbLang | null>(null)
  const first = picked1 ?? state?.lang?.now ?? 'english'
  // Who is on the covers: the one talking (their best photos first) until someone else is chosen; Mixed (the first
  // ones each someone else) only when picked (user, 2026-12-10: the best first, not all mixed; was the default 2026-12-09)
  const [mix, setMix] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const { change, setSel } = s
  const { setShown } = s
  const pick = useCallback((id: number, who?: string | null) => { change(who === undefined ? { style: id } : { style: id, who, photo: 0 }, 'style'); setShown(true); setSel(null) }, [change, setShown, setSel])
  const hidden = useMemo(() => (cover && Object.values(custom.o).some(v => v.hide) ? elementsOf(cover, style, custom).filter(e => e.hidden) : []), [cover, style, custom])
  const picked = s.els.find(e => e.id === s.sel && !e.hidden) ?? null
  const pickedTab = picked && tabOf(picked)
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!pickedTab) return
    setTab(pickedTab)
    const f = requestAnimationFrame(() => panel.current?.querySelector('[data-picked]')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
    return () => cancelAnimationFrame(f)
  }, [picked?.id, s.taps]) // eslint-disable-line react-hooks/exhaustive-deps
  const toFront = (front: boolean) => {
    if (!picked) return
    const zs = s.els.filter(e => e.id !== picked.id).map(e => e.z)
    // (behind: just under the lowest thing, still over the background)
    s.edit(picked.id, { z: front ? Math.max(1e5, ...zs) + 1 : Math.min(...zs) - .01 })
  }
  const lime = 'w-full h-10 rounded-lg text-[13px] font-bold text-black bg-[#c8ff00] hover:bg-[#d4ff3d] disabled:opacity-50 inline-flex items-center justify-center gap-2'
  const alert = s.error && <p role="alert" className="mt-3 text-[12px]" style={{ color: '#f87171' }}>{s.error}</p>

  if (!state) return <div className="p-4">{s.error ? <>{alert}<button type="button" onClick={s.retry} className={`${BTN} mt-3 h-9 px-3 text-[13px]`} style={{ border: `1px solid ${fg(0.14)}` }}>Try again</button></> : <Spinner />}</div>
  if (!ready) {
    const working = state.status === 'queued' || state.status === 'running'
    return (
      <div className="p-4 min-h-full flex flex-col">
        {working ? (
          <div role="status" className="flex flex-col items-center gap-3 py-8 text-center"><Spinner /><p className="text-[13px] font-semibold">Making your covers</p><p className="text-[12px]" style={{ color: fg(0.6) }}>Cutting out the people, then painting the covers: a few minutes. You can go on editing, or close this and come back.</p></div>
        ) : state.status === 'no_words' ? <NoWords state={state} onCaptions={s.captionsFirst} onType={t => s.start({ text: t })} />
          : state.status === 'unavailable' ? <p className="text-[13px]" style={{ color: fg(0.7) }}>Thumbnails are being set up. Try again in a few minutes.</p> : (
          <div className="flex flex-col gap-3 min-h-full">
            {state.status === 'failed'
              ? <p role="alert" className="text-xs leading-relaxed" style={{ color: fg(0.75) }}>The thumbnail could not be made this time. Nothing was used.</p>
              : <p className="text-xs leading-relaxed" style={{ color: fg(0.6) }}>Covers designed for this clip from <b style={{ color: 'var(--ed-text)' }}>clean cut-outs</b> of the people in it and what is said in it.</p>}
            <HowItWorks />
            {/* (kept in sight at the foot of the sidebar however short the window: user, 2026-12-09) */}
            <div className="sticky bottom-0 -mx-4 -mb-4 px-4 pt-3 pb-4 mt-auto flex flex-col gap-2" style={{ background: 'linear-gradient(transparent, var(--ed-panel) 14px)' }}>
              {/* The cover's language, chosen before the AI writes it (user, 2026-12-10: none spent on the wrong one) */}
              {state.lang?.indic && (
                <div className="flex flex-col gap-1.5">
                  <span className="text-[11.5px] font-semibold" style={{ color: fg(0.7) }}>Language of the cover</span>
                  <Segs label="Language of the cover" value={first} list={LANGS.map(l => [l, LANG_NAME[l]])} onPick={setFirst} />
                  <span className="text-[11px] leading-snug" style={{ color: fg(0.55) }}>{LANG_HINT[first]}</span>
                </div>
              )}
              <button type="button" disabled={!!s.busy} onClick={() => s.start({ lang: state.lang?.indic ? first : undefined })} className={lime}>{s.busy ? <Spinner /> : <ThumbnailIcon />}{state.status === 'failed' ? 'Try again' : 'Make thumbnail'}</button>
              <p className="text-[11px] text-center" style={{ color: fg(0.55) }}>Uses AI once for this clip · saved with it · takes a few minutes</p>
            </div>
          </div>
        )}
        {alert}
      </div>
    )
  }

  const who = choice.who ?? null
  // (the covers: the AI's designs from the clean cut-outs and the words; the 20 pre-built styles are gone, 2026-12-19)
  const order = styleOrder(ready.plan), texts = textsOf(ready.plan, choice, ready.brand), fields = fieldsOf(ready.plan, style)
  // (painted covers: their people are in the picture, and each has a title of its own)
  const painted = !!order.length && !!ready.plan.designs?.every(d => d.paint), own = !!designOf(ready.plan, style)?.paint
  const firstN = order.length, designing = ready.more && !order.length
  const changed = Object.values(choice.custom ?? {}).some(isCustom) || Object.keys(choice.texts).length > 0
  const add = 'flex flex-col items-center justify-center gap-1 h-16 rounded-lg text-[12px] font-semibold transition-colors hover:bg-[rgb(var(--ed-fg)/0.08)]', edge = { border: `1px solid ${fg(0.14)}` }
  const stickers = (on: string | null, onPick: (x: string) => void, list: readonly string[]) => (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(40px,1fr))] gap-1.5">
      {list.map(x => (
        <button key={x} type="button" aria-pressed={on === x} aria-label={x === 'none' ? 'No sticker' : x.replace('-', ' ')} onClick={() => onPick(x)} className="aspect-square flex items-center justify-center rounded-lg text-[10px] font-semibold hover:bg-[rgb(var(--ed-fg)/0.08)]" style={{ boxShadow: on === x ? 'inset 0 0 0 2px #c8ff00' : `inset 0 0 0 1px ${fg(0.12)}`, color: fg(0.7) }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {x === 'none' ? 'None' : <img src={stickerUrl(x)} alt="" loading="lazy" width={28} height={28} />}
        </button>
      ))}
    </div>
  )
  return (
    <div ref={panel} className="p-3 flex flex-col gap-3"
      // (a photo dropped here goes on the cover, not on the clip's timeline)
      onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.stopPropagation() } }}
      onDrop={e => { if (e.dataTransfer.files.length) { e.preventDefault(); e.stopPropagation(); void s.addPhotos([...e.dataTransfer.files]) } }}>
      {/* Undo · Redo · Download and the four tabs stay at the top while the sidebar scrolls (user, 2026-12-09) */}
      <div className="sticky top-0 z-20 -mx-3 -mt-3 px-3 pt-3 pb-2 flex flex-col gap-2" style={{ background: 'var(--ed-panel, #101012)', boxShadow: '0 8px 12px -10px rgba(0,0,0,0.6)' }}>
      {/* Undo · Redo as one pair of icons, Original (only once the style is changed), the language, Download (user,
          2026-12-10). (relative: the language's menu opens across the whole row) */}
      <div className="relative flex items-center gap-1.5">
        <div className="flex items-center h-8 p-0.5 rounded-lg" style={{ background: fg(0.06), border: `1px solid ${fg(0.1)}` }}>
          <button type="button" className={TOOL} disabled={!s.canUndo} onClick={s.undo} aria-label="Undo" title="Undo (Ctrl+Z)"><Icon d="M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></button>
          <span aria-hidden="true" className="w-px h-4" style={{ background: fg(0.14) }} />
          <button type="button" className={TOOL} disabled={!s.canRedo} onClick={s.redo} aria-label="Redo" title="Redo (Ctrl+Y)"><Icon d="M15 14l5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13" /></button>
        </div>
        {isCustom(custom) && (
          <button type="button" onClick={s.original} aria-label="Original" title="Original: this style as it came, your changes to it go (Undo brings them back)"
            className="w-8 h-8 shrink-0 inline-flex items-center justify-center rounded-lg transition-colors hover:bg-[rgb(var(--ed-fg)/0.1)]" style={{ border: `1px solid ${fg(0.1)}`, color: fg(0.8) }}>
            <Icon d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5" />
          </button>
        )}
        {ready.lang?.indic && ready.plan.from !== 'typed' && <LangMenu s={s} />}
        <button type="button" disabled={!cover || !!s.busy || !order.length} onClick={s.download} title="Download the selected cover"
          className="ml-auto h-8 pl-2.5 pr-3 inline-flex items-center gap-1.5 rounded-lg text-[12px] font-bold text-black bg-[#c8ff00] hover:bg-[#d4ff3d] disabled:opacity-50">
          {s.busy === 'save' ? <Spinner /> : <Icon d="M12 4v11m0 0l-4.5-4.5M12 15l4.5-4.5M5 20h14" />}Download
        </button>
      </div>
      {/* The cover as the video's first moment (spec 014 stage F): Instagram shows it on the profile, YouTube offers it */}
      <div className="flex items-center gap-2 text-[11.5px]" data-first-frame>
        {s.firstFrame ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={s.firstFrame} alt="" className="w-6 h-[42px] rounded object-cover shrink-0" style={{ border: `1px solid ${fg(0.15)}` }} />
            <span className="flex-1 min-w-0" style={{ color: fg(0.75) }}>Your next export starts with this cover</span>
            <button type="button" disabled={!cover || !!s.busy} onClick={() => void s.startWith(true)} className="underline disabled:opacity-50" style={{ color: fg(0.8) }} data-first-frame-use>Use this one</button>
            <button type="button" disabled={!!s.busy} onClick={() => void s.startWith(false)} className="underline disabled:opacity-50" style={{ color: fg(0.6) }} data-first-frame-remove>Remove</button>
          </>
        ) : (
          <button type="button" disabled={!cover || !!s.busy || !order.length} onClick={() => void s.startWith(true)} data-first-frame-set
            title="The cover shows for a moment at the start of your exported video: Instagram uses it as the cover, YouTube offers it as the thumbnail"
            className="h-7 px-2.5 inline-flex items-center gap-1.5 rounded-lg font-semibold disabled:opacity-50" style={{ border: `1px solid ${fg(0.15)}`, color: fg(0.85) }}>
            {s.busy === 'first' ? <Spinner /> : <Icon d="M8 5v14l11-7z" />}Start my video with this cover
          </button>
        )}
      </div>
      <div role="tablist" className="grid grid-cols-4 p-1 rounded-lg" style={{ background: fg(0.06) }}>
        {TABS.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className="h-7 rounded-md text-[11.5px] font-semibold min-w-0 truncate" style={tab === id ? { background: fg(0.14), color: 'var(--ed-text)' } : { color: fg(0.6) }}>{label}</button>)}
      </div>
      </div>
      {!s.shown && <button type="button" onClick={() => s.setShown(true)} className="text-[12px] underline self-start" style={{ color: fg(0.65) }}>Show the cover in the preview</button>}

      {tab === 'styles' && (
        <>
          {!painted && ready.people.length > 1 && s.whos.length > 1 && <WhoMenu s={s} mix={mix} onMix={() => setMix(true)} onWho={k => { setMix(false); s.change({ who: k, photo: 0 }) }} />}
          {/* As many covers a row as the sidebar's width holds: 1, 2 or 3 (user, 2026-12-10), each a share of the 6 first */}
          {designing && <p role="status" className="text-[12px] flex items-center gap-2" style={{ color: fg(0.65) }}><Spinner />Designing covers for this clip…</p>}
          <div className="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-3 p-0.5">
            {/* Mixed: the first ones show different people and groups in turn, the one picked first; the rest (and every
                one once a combination is chosen) the one picked */}
            {order.map((id, i) => {
              // (a design has the people the AI put on it: not mixed)
              const ws = [who, ...s.mixed.filter(w => w !== who)], w = mix && i < firstN && !isDesign(id) ? ws[i % ws.length] : who
              const name = !painted && ready.people.length > 1 ? `${styleName(ready.plan, id)}${w === who ? '' : ` · ${w?.includes('+') ? 'group' : 'another person'}`}` : styleName(ready.plan, id)
              // (marked whether or not the preview shows it: it is the one Download saves)
              return <Card key={`${id}-${w}`} cover={s.coverFor(w)} style={id} width={280} name={name} custom={choice.custom?.[id]} on={id === style && w === who} first={id === style && w === who} onPick={x => pick(x, w === who ? undefined : w)} />
            })}
          </div>
          {ready.remaking && <p role="status" className="text-[12px] leading-relaxed flex items-start gap-2" style={{ color: fg(0.75) }}><Spinner />{REMAKING}</p>}
          {painted && ready.more && !ready.remaking && <p role="status" className="text-[12px] flex items-center gap-2" style={{ color: fg(0.65) }}><Spinner />{s.painting ? 'Painting covers with the people you picked…' : 'More covers are being painted…'}</p>}
          {!order.length && !ready.more && <p role="status" className="p-3 rounded-lg text-[12px] leading-relaxed" style={{ ...edge, color: fg(0.75) }}>{noCovers(ready)}</p>}
          {ready.changed && <p className="text-[12px]" style={{ color: fg(0.6) }}>The clip was trimmed since. Make again for new words and photos.</p>}
          {sure ? (
            <div className="p-3 rounded-lg flex flex-col gap-2 text-[12px]" style={edge}>
              New covers take the place of these when they are ready, and your changes to these go.
              <span className="flex gap-2"><button type="button" onClick={() => setSure(false)} className={`${BTN} h-8 flex-1`} style={edge}>Keep these</button><button type="button" onClick={() => { setSure(false); void s.start({ again: true, lang: ready.lang?.now }) }} className={`${BTN} h-8 flex-1`} style={{ ...edge, color: '#f87171' }}>Make again</button></span>
            </div>
          ) : <button type="button" disabled={!!s.busy || ready.more} onClick={() => (changed ? setSure(true) : void s.start({ again: true, lang: ready.lang?.now }))} className={`${BTN} h-9 text-[13px]`} style={edge}>{s.busy === 'make' && <Spinner />}Make again</button>}
        </>
      )}

      {tab === 'title' && (
        <div className="flex flex-col gap-2.5">
          {picked && pickedTab === 'title' && !fields.includes(picked.id as TextField) && <PickedBar s={s} el={picked} onOrder={toFront} />}
          {!own && <><p className="text-[12px] font-semibold">Titles from your clip <span className="font-normal" style={{ color: fg(0.55) }}>· best first</span></p>
          <TitleMenu titles={ready.plan.titles?.length ? ready.plan.titles : [ready.plan.text]} texts={texts} onPick={t => s.change({ texts: { ...choice.texts, top: t.top, key: t.key, bottom: t.bottom } }, 'title')} /></>}
          <p className={`text-[12px] font-semibold ${own ? '' : 'mt-2'}`}>{own ? 'This cover’s title' : 'Edit the title'}{own && <span className="font-normal" style={{ color: fg(0.55) }}> · type your own words over it</span>}</p>
          {fields.map((f, i) => {
            const lit = picked?.id === f
            return (
              <div key={f} className="flex flex-col gap-1.5">
                <label className="flex flex-col gap-1 text-[11px]" style={{ color: lit ? '#c8ff00' : fg(0.6), fontWeight: lit ? 700 : undefined }}>
                  {TEXT_FIELDS[f]}
                  {/* (not taken over when a pick on the cover opened the tab: the arrow keys and Delete stay the cover's) */}
                  <input autoFocus={i === 0 && !picked} value={texts[f]} maxLength={MAX_TEXT} onFocus={() => { s.setShown(true); s.setSel(f) }} onChange={e => s.change({ texts: { ...choice.texts, [f]: e.target.value } }, `text:${f}`)}
                    className="h-9 px-3 rounded-lg text-sm outline-none" style={{ background: fg(0.06), border: `1px solid ${lit ? '#c8ff00' : fg(0.14)}`, boxShadow: lit ? '0 0 0 2px rgba(200,255,0,0.2)' : undefined, color: 'var(--ed-text)', fontWeight: 400 }} />
                </label>
              </div>
            )
          })}
          {/* One place for the lines' colour, order and Delete: it changes the line picked, in a box above or on the
              cover (user, 2026-12-10: not a set under every line) */}
          {picked && fields.includes(picked.id as TextField)
            ? <LineStyle s={s} el={picked} onOrder={toFront} />
            : fields.length > 0 && <p className="p-3 rounded-xl text-[11.5px] text-center" style={{ border: `1px dashed ${fg(0.16)}`, color: fg(0.55) }}>Pick a line above, or click it on the cover, to change its colour.</p>}
        </div>
      )}

      {tab === 'people' && picked && pickedTab === 'people' && <PickedBar s={s} el={picked} onOrder={toFront} />}
      {tab === 'people' && painted ? <PaintWith key={`${style}`} s={s} on={designOf(ready.plan, style)?.paint?.who ?? []} /> : tab === 'people' && <People s={s} onChosen={() => setMix(false)} />}

      {tab === 'add' && (
        <>
          {picked && pickedTab === 'add' && <PickedBar s={s} el={picked} onOrder={toFront} />}
          <div className="grid grid-cols-4 gap-2">
            <button type="button" className={add} style={edge} onClick={() => s.add({ type: 'text', text: 'Your text', size: 130, font: 'heavy', color: '#ffffff', outline: '#000000' })}><span className="text-lg leading-none font-black">T</span>Text</button>
            <button type="button" className={add} style={edge} disabled={s.busy === 'photo'} onClick={() => file.current?.click()}>{s.busy === 'photo' ? <Spinner /> : <span className="text-lg leading-none">▣</span>}Photo</button>
            <button type="button" className={add} style={edge} onClick={() => s.add({ type: 'ring', size: 320, color: '#ff1c1c', outline: '#000000' })}><span className="text-lg leading-none">◯</span>Circle</button>
            <button type="button" className={add} style={edge} onClick={() => s.add({ type: 'arrow', size: 300, color: '#ff1c1c', outline: '#000000' })}><span className="text-lg leading-none">➜</span>Arrow</button>
          </div>
          <input ref={file} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={e => { const f = [...(e.target.files ?? [])]; e.target.value = ''; void s.addPhotos(f) }} />
          {hidden.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[12px]"><span style={{ color: fg(0.6) }}>Put back:</span>
              {hidden.map(e => <button key={e.id} type="button" onClick={() => { s.edit(e.id, { hide: undefined }); s.setSel(e.id) }} className={`${BTN} h-7 px-2`} style={edge}>{nameOf(e)}</button>)}
            </div>
          )}
          <p className="text-[12px] font-semibold mt-1">Stickers</p>
          {stickers(null, x => s.add({ type: 'sticker', sticker: x, size: 240 }), STICKERS)}
        </>
      )}
      {alert}
    </div>
  )
}

/** A title's number: the best one lime */
const Num = ({ i }: { i: number }) => <span className="shrink-0 w-6 h-6 rounded-full grid place-items-center text-[12px] font-black" style={i === 0 ? { background: '#c8ff00', color: '#000' } : { background: fg(0.1), color: fg(0.75) }}>{i + 1}</span>
const Best = () => <span className="shrink-0 px-1.5 py-0.5 rounded text-[9.5px] font-bold uppercase tracking-wide" style={{ background: 'rgba(200,255,0,0.14)', color: '#c8ff00' }}>Best</span>
/** A title's three lines, the big word bold */
const Lines = ({ t, on }: { t: Rows; on?: boolean }) => (
  <span className="min-w-0 flex-1">
    {t.top && <span className="block text-[11.5px] leading-snug truncate" style={{ color: fg(0.7) }}>{t.top}</span>}
    <span className="block text-[14px] font-black leading-snug truncate" style={{ color: on ? '#c8ff00' : 'var(--ed-text)' }}>{t.key}</span>
    {t.bottom && <span className="block text-[11.5px] leading-snug truncate" style={{ color: fg(0.7) }}>{t.bottom}</span>}
  </span>
)

/**
 * The AI's titles, ranked (the one most likely to stop a viewer first: user, 2026-12-09), as one dropdown showing the
 * one on the cover (user, 2026-12-10: the five in a row took too much room). Words typed over it: "Your own title"
 */
function TitleMenu({ titles, texts, onPick }: { titles: Rows[]; texts: Rows; onPick: (t: Rows) => void }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const out = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false) } }
    document.addEventListener('pointerdown', out)
    document.addEventListener('keydown', esc, true)
    return () => { document.removeEventListener('pointerdown', out); document.removeEventListener('keydown', esc, true) }
  }, [open])
  const at = titles.findIndex(t => texts.top === t.top && texts.key === t.key && texts.bottom === t.bottom)
  return (
    <div ref={box} className="relative">
      <button type="button" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(o => !o)}
        className="w-full text-left pl-2 pr-3 py-2 rounded-lg flex items-center gap-2.5 transition-colors hover:bg-[rgb(var(--ed-fg)/0.06)]" style={{ boxShadow: `inset 0 0 0 1px ${open ? '#c8ff00' : fg(0.16)}`, background: fg(0.04) }}>
        {at >= 0 ? <><Num i={at} /><Lines t={titles[at]} /></> : <span className="flex-1 pl-1 text-[13px] font-semibold">Your own title</span>}
        {at === 0 && <Best />}
        <span className="shrink-0 text-[10px]" style={{ color: fg(0.6) }}>{open ? '▲' : '▼'}</span>
      </button>
      {open && (
        <div role="listbox" aria-label="Titles from your clip" className="absolute left-0 right-0 top-[calc(100%+4px)] z-30 p-1 rounded-lg flex flex-col gap-0.5 max-h-[340px] overflow-y-auto"
          style={{ background: 'var(--ed-panel, #101012)', border: `1px solid ${fg(0.16)}`, boxShadow: '0 12px 28px rgba(0,0,0,0.55)' }}>
          {titles.map((t, i) => (
            <button key={i} type="button" role="option" aria-selected={i === at} aria-label={`Title ${i + 1}${i === 0 ? ', the best' : ''}`} onClick={() => { onPick(t); setOpen(false) }}
              className="w-full text-left pl-1.5 pr-2.5 py-1.5 rounded-md flex items-center gap-2.5 hover:bg-[rgb(var(--ed-fg)/0.08)]" style={i === at ? { background: 'rgba(200,255,0,0.08)' } : undefined}>
              <Num i={i} /><Lines t={t} on={i === at} />
              {i === 0 && <Best />}
              <span className="shrink-0 w-4 text-center" style={{ color: '#c8ff00' }}>{i === at ? '✓' : ''}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

const LANG_NAME: Record<ThumbLang, string> = { english: 'English', native: 'Native', hybrid: 'Hybrid' }
const LANG_HINT: Record<ThumbLang, string> = {
  english: 'Titles in English.',
  native: 'In the language spoken, in its own letters (తెలుగు, हिंदी…).',
  hybrid: 'In the language spoken, in English letters (“ee cinema tanadi”).',
}

/**
 * The cover's language after it was made (user, 2026-12-10: in the top bar, before Download): another one writes new
 * titles in it, one AI call, asked first; the photos, people, style and changes stay
 */
function LangMenu({ s }: { s: CoverStudio }) {
  const info = s.ready!.lang!, busy = !!(info.pending ?? s.wanted)
  const [open, setOpen] = useState(false)
  const [ask, setAsk] = useState<ThumbLang | null>(null)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const out = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) { setOpen(false); setAsk(null) } }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); setAsk(null) } }
    document.addEventListener('pointerdown', out)
    document.addEventListener('keydown', esc, true)
    return () => { document.removeEventListener('pointerdown', out); document.removeEventListener('keydown', esc, true) }
  }, [open])
  const shown = info.pending ?? s.wanted ?? info.now
  const still = s.ready!.more
  return (
    <div ref={box} className="min-w-0">
      <button type="button" aria-haspopup="menu" aria-expanded={open} disabled={busy || still} onClick={() => setOpen(o => !o)}
        title={busy ? `Writing the titles in ${LANG_NAME[shown]}…` : still ? 'The covers are still being made' : 'Language of the cover'}
        className="h-8 pl-2 pr-1.5 inline-flex items-center gap-1 rounded-lg text-[12px] font-semibold transition-colors hover:bg-[rgb(var(--ed-fg)/0.1)] disabled:opacity-70"
        style={{ border: `1px solid ${open ? '#c8ff00' : fg(0.1)}`, color: 'var(--ed-text)' }}>
        {busy ? <Spinner /> : <Icon d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c2.5 2.7 3.6 5.7 3.6 9s-1.1 6.3-3.6 9c-2.5-2.7-3.6-5.7-3.6-9S9.5 5.7 12 3z" />}
        <span className="truncate">{LANG_NAME[shown]}</span>
        <span className="text-[9px]" style={{ color: fg(0.6) }}>▼</span>
      </button>
      {open && (
        <div role="menu" className="absolute left-0 right-0 top-[calc(100%+6px)] z-40 p-1.5 rounded-lg" style={{ background: 'var(--ed-panel, #101012)', border: `1px solid ${fg(0.16)}`, boxShadow: '0 12px 28px rgba(0,0,0,0.55)' }}>
          {ask ? (
            <div className="p-2 flex flex-col gap-2.5 text-[12px] leading-relaxed">
              <p><b>New titles in {LANG_NAME[ask]}?</b> <span style={{ color: fg(0.65) }}>Uses AI once, about 10 seconds. Your photos, people, style and changes stay; titles you picked or typed are replaced.</span></p>
              <span className="flex gap-2">
                <button type="button" onClick={() => setAsk(null)} className={`${BTN} h-8 flex-1 text-[12px]`} style={{ border: `1px solid ${fg(0.14)}` }}>Cancel</button>
                <button type="button" onClick={() => { const l = ask; setAsk(null); setOpen(false); void s.setLang(l) }} className="h-8 flex-1 rounded-lg text-[12px] font-bold text-black bg-[#c8ff00] hover:bg-[#d4ff3d]">Change</button>
              </span>
            </div>
          ) : LANGS.map(l => (
            <button key={l} type="button" role="menuitemradio" aria-checked={l === info.now} onClick={() => (l === info.now ? setOpen(false) : setAsk(l))}
              className="w-full text-left px-2.5 py-2 rounded-md flex items-start gap-2 hover:bg-[rgb(var(--ed-fg)/0.08)]" style={l === info.now ? { background: 'rgba(200,255,0,0.08)' } : undefined}>
              <span className="flex-1 min-w-0">
                <span className="block text-[13px] font-bold" style={{ color: l === info.now ? '#c8ff00' : 'var(--ed-text)' }}>{LANG_NAME[l]}</span>
                <span className="block text-[11px] leading-snug" style={{ color: fg(0.6) }}>{LANG_HINT[l]}</span>
              </span>
              {l === info.now && <span className="mt-0.5" style={{ color: '#c8ff00' }}>✓</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** The people of a combination (null: the one speaking) */
const idsOf = (ready: ThumbReady, k: string | null) => (k ? k.split('+') : ready.people.filter(p => p.auto).map(p => p.id))

function Faces({ ready, ids }: { ready: ThumbReady; ids: string[] }) {
  return (
    <span className="flex shrink-0">
      {ids.map((id, i) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={id} src={ready.people.find(p => p.id === id)?.face} alt="" className="w-6 h-6 rounded-full object-cover" style={{ marginLeft: i ? -8 : 0, boxShadow: '0 0 0 1.5px var(--ed-panel, #101012)' }} />
      ))}
    </span>
  )
}

/**
 * Styles' "Who's on the covers": Mixed, or one of the combinations already cut out (People), by size: every cover then
 * shows them (user, 2026-12-09)
 */
function WhoMenu({ s, mix, onMix, onWho }: { s: CoverStudio; mix: boolean; onMix: () => void; onWho: (k: string | null) => void }) {
  const ready = s.ready!
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const out = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false) } }
    document.addEventListener('pointerdown', out)
    document.addEventListener('keydown', esc, true)
    return () => { document.removeEventListener('pointerdown', out); document.removeEventListener('keydown', esc, true) }
  }, [open])
  const everyone = ready.people.length, now = s.choice.who ?? null
  const sizeOf = (k: string | null) => idsOf(ready, k).length
  const label = (k: string | null) => {
    const n = sizeOf(k)
    return n === 1 ? (k === null || ready.people.find(p => p.id === k)?.auto ? 'Speaking' : 'Single') : n === everyone ? `All ${n}` : n === 2 ? 'Duo' : n === 3 ? 'Trio' : `Group of ${n}`
  }
  const SECTIONS: Array<[string, (n: number) => boolean]> = [['Single', n => n === 1], ['Duo', n => n === 2 && n < everyone], ['Trio', n => n === 3 && n < everyone], ['Group', n => n > 3 && n < everyone], ['All', n => n === everyone]]
  const row = 'w-full h-9 px-2 flex items-center gap-2 rounded-md text-[12.5px] font-semibold text-left hover:bg-[rgb(var(--ed-fg)/0.08)]'
  const tick = (on: boolean) => <span className="ml-auto w-4 text-center" style={{ color: '#c8ff00' }}>{on ? '✓' : ''}</span>
  return (
    <div ref={box} className="relative">
      <button type="button" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(o => !o)}
        className="w-full h-10 px-2.5 flex items-center gap-2 rounded-lg text-[12.5px] font-semibold" style={{ border: `1px solid ${fg(0.14)}`, background: fg(0.04) }}>
        <span style={{ color: fg(0.6) }}>On the covers</span>
        {mix ? <span className="ml-1">Mixed</span> : <><Faces ready={ready} ids={idsOf(ready, now)} /><span>{label(now)}</span></>}
        <span className="ml-auto text-[10px]" style={{ color: fg(0.6) }}>{open ? '▲' : '▼'}</span>
      </button>
      {open && (
        <div role="listbox" className="absolute left-0 right-0 top-11 z-30 p-1 rounded-lg max-h-[360px] overflow-y-auto" style={{ background: 'var(--ed-panel, #101012)', border: `1px solid ${fg(0.16)}`, boxShadow: '0 12px 28px rgba(0,0,0,0.55)' }}>
          <button type="button" role="option" aria-selected={mix} className={row} onClick={() => { onMix(); setOpen(false) }}>
            <span>Mixed</span><span className="text-[11px] font-normal" style={{ color: fg(0.55) }}>different people on each</span>{tick(mix)}
          </button>
          {SECTIONS.map(([name, fits]) => {
            // (the one speaking once: their own photos, not a cut-out of them alone)
            const ks = s.whos.filter(k => fits(sizeOf(k)) && !(k && !k.includes('+') && ready.people.find(p => p.id === k)?.auto))
            if (!ks.length) return null
            return (
              <div key={name} className="pt-1">
                <p className="px-2 pt-1 pb-0.5 text-[10.5px] font-bold uppercase tracking-wide" style={{ color: fg(0.45) }}>{name}</p>
                {ks.map(k => (
                  <button key={k ?? 'auto'} type="button" role="option" aria-selected={!mix && now === k} className={row} onClick={() => { onWho(k); setOpen(false) }}>
                    <Faces ready={ready} ids={idsOf(ready, k)} /><span>{label(k)}</span>{tick(!mix && now === k)}
                  </button>
                ))}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

/**
 * Painted covers' People: everyone with a clean cut-out; the ones picked get covers of their own, painted after the
 * others (user 2026-12-21). `on`: who is on the cover shown
 */
function PaintWith({ s, on }: { s: CoverStudio; on: string[] }) {
  const ready = s.ready!, can = ready.people.filter(p => ready.paintable?.includes(p.id))
  const [picked, setPicked] = useState<string[]>(() => on.filter(id => can.some(p => p.id === id)))
  const n = picked.length
  if (!can.length) return <p className="text-[12px] leading-relaxed" style={{ color: fg(0.6) }}>Press Make again on the Styles tab to choose who is on the covers.</p>
  const one = ready.people.find(p => p.id === picked[picked.length - 1]) ?? can[0]
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[13px] font-bold">{can.length === 1 ? '1 person to put on covers' : `${can.length} people to put on covers`}</p>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(84px,1fr))] gap-2">
        {can.map(p => {
          const sel = picked.includes(p.id)
          return (
            <button key={p.id} type="button" aria-pressed={sel} aria-label={p.auto ? 'The person speaking' : 'A person in the clip'} onClick={() => setPicked(x => (sel ? x.filter(y => y !== p.id) : [...x, p.id]))}
              className="relative block w-full aspect-square rounded-xl overflow-hidden" style={{ boxShadow: sel ? '0 0 0 3px #c8ff00' : `0 0 0 1px ${fg(0.14)}` }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.face} alt="" className="w-full h-full object-cover" />
              {p.auto && <span className="absolute left-1 bottom-1 px-1.5 py-0.5 rounded-md text-[9.5px] font-bold" style={{ background: 'rgba(0,0,0,0.7)', color: '#fff' }}>Speaking</span>}
              {sel && <span className="absolute right-1 top-1 w-5 h-5 rounded-full grid place-items-center text-[11px] font-black" style={{ background: '#c8ff00', color: '#000' }}>✓</span>}
            </button>
          )
        })}
      </div>
      <button type="button" disabled={!n || n > 5 || ready.more} onClick={() => void s.paintPeople(picked)}
        className="w-full h-10 rounded-lg text-[13px] font-bold text-black bg-[#c8ff00] hover:bg-[#d4ff3d] disabled:opacity-50 inline-flex items-center justify-center gap-2">
        {ready.more && <Spinner />}{ready.more ? 'Painting covers…' : !n ? 'Pick someone' : n > 5 ? 'Up to 5 people' : n === 1 ? 'Paint covers with this person' : `Paint covers with these ${n}`}
      </button>
      <p className="text-[11.5px] leading-snug" style={{ color: fg(0.6) }}>Up to 2 new covers, after the ones you have. It takes a few minutes.</p>
      {FRAME_STRIP && <FramesOf key={one.id} clipId={ready.clip_id} person={one} />}
    </div>
  )
}

/** Who is on the cover: everyone found in the clip, any of them, alone or combined (user, 2026-12-09) */
function People({ s, onChosen }: { s: CoverStudio; onChosen: () => void }) {
  const ready = s.ready!
  const now = s.choice.who ? s.choice.who.split('+') : ready.people.filter(p => p.auto).map(p => p.id)
  const [picked, setPicked] = useState<string[]>(now)
  // (whose frames show under the people: the last one tapped)
  const [focus, setFocus] = useState<string | null>(null)
  const nowKey = now.join('+')
  useEffect(() => { setPicked(nowKey.split('+').filter(Boolean)) }, [nowKey])
  if (!ready.people.length) return <p className="text-[12px] leading-relaxed" style={{ color: fg(0.6) }}>These covers were made before people could be picked. Press Make again on the Styles tab to choose who is on the cover.</p>
  const key = whoKey(picked), same = key === whoKey(now), making = !!s.pending
  const everyone = ready.people.length, n = picked.length
  const edge = { border: `1px solid ${fg(0.14)}` }
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-baseline gap-2">
        <p className="text-[13px] font-bold">{everyone === 1 ? '1 person in this clip' : `${everyone} people in this clip`}</p>
        {everyone > 1 && (
          <button type="button" className="ml-auto text-[11.5px] font-semibold underline-offset-2 hover:underline" style={{ color: fg(0.7) }}
            onClick={() => setPicked(n === everyone ? [] : ready.people.map(p => p.id))}>{n === everyone ? 'Clear' : 'Select all'}</button>
        )}
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(84px,1fr))] gap-2">
        {ready.people.map(p => {
          const on = picked.includes(p.id)
          return (
            <button key={p.id} type="button" aria-pressed={on} onClick={() => { setPicked(x => (on ? x.filter(y => y !== p.id) : [...x, p.id])); setFocus(p.id) }} className="flex flex-col gap-1 text-left">
              <span className="relative block w-full aspect-square rounded-xl overflow-hidden" style={{ boxShadow: on ? '0 0 0 3px #c8ff00' : `0 0 0 1px ${fg(0.14)}` }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.face} alt={p.auto ? 'The person speaking' : 'A person in the clip'} className="w-full h-full object-cover" />
                {p.auto && <span className="absolute left-1 bottom-1 px-1.5 py-0.5 rounded-md text-[9.5px] font-bold" style={{ background: 'rgba(0,0,0,0.7)', color: '#fff' }}>Speaking</span>}
                {on && <span className="absolute right-1 top-1 w-5 h-5 rounded-full grid place-items-center text-[11px] font-black" style={{ background: '#c8ff00', color: '#000' }}>✓</span>}
              </span>
            </button>
          )
        })}
        {/* (the others are still being cut out: each comes in once it cut out cleanly) */}
        {ready.finding && (
          <span className="flex flex-col items-center justify-center gap-1.5 w-full aspect-square rounded-xl text-[10.5px] font-semibold text-center" style={{ border: `1px dashed ${fg(0.2)}`, color: fg(0.55) }}>
            <Spinner />Finding more
          </span>
        )}
      </div>
      <button type="button" disabled={!n || same || making} onClick={() => { onChosen(); void s.pickPeople(picked) }}
        className="w-full h-10 rounded-lg text-[13px] font-bold text-black bg-[#c8ff00] hover:bg-[#d4ff3d] disabled:opacity-50 inline-flex items-center justify-center gap-2">
        {making && <Spinner />}{making ? (n > 1 ? `Combining ${n} people…` : 'Cutting them out…') : same ? 'On the cover now' : !n ? 'Pick someone' : n === 1 ? 'Put this person on the cover' : n === everyone ? `Combine all ${n}` : `Combine ${n} people`}
      </button>
      {s.whos.some(k => k?.includes('+')) && (
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap gap-1.5">
            {/* (the one speaking and the groups made: each person alone is one tap in the grid above) */}
            {[null, ...s.whos.filter(k => k?.includes('+'))].map(k => {
              const ids = k ? k.split('+') : ready.people.filter(p => p.auto).map(p => p.id), on = (s.choice.who ?? null) === k
              return (
                <button key={k ?? 'auto'} type="button" onClick={() => { onChosen(); s.change({ who: k, photo: 0 }) }} title={k?.includes('+') ? `Group of ${ids.length}` : k ? 'This person' : 'The one speaking'}
                  className={`${BTN} h-8 pl-1 pr-2.5 text-[11.5px]`} style={{ ...edge, boxShadow: on ? 'inset 0 0 0 1.5px #c8ff00' : undefined }}>
                  {/* (their faces, a little overlapped) */}
                  <span className="flex">{ids.map((id, i) => <img key={id} src={ready.people.find(p => p.id === id)?.face} alt="" className="w-6 h-6 rounded-full object-cover" style={{ marginLeft: i ? -8 : 0, boxShadow: `0 0 0 1.5px var(--ed-panel, #101012)` }} />)}</span>
                  {k?.includes('+') ? `Group of ${ids.length}` : k ? '' : 'Speaking'}
                </button>
              )
            })}
          </div>
        </div>
      )}
      {FRAME_STRIP && (() => {
        const one = ready.people.find(p => p.id === focus) ?? ready.people.find(p => p.id === picked[picked.length - 1]) ?? ready.people.find(p => p.auto)
        return one ? <FramesOf key={one.id} clipId={ready.clip_id} person={one} /> : null
      })()}
    </div>
  )
}

const clock = (cs: number) => (cs < 0 ? '?' : `${Math.floor(cs / 6000)}:${((cs % 6000) / 100).toFixed(2).padStart(5, '0')}`)
const TILE = 58

/** A person's faces through the whole clip as the tools saw them (testing on QA, FRAME_STRIP; user 2026-12-18): which
 *  frames were tried, cut out and kept for the covers, which were moved to the exact best frame, and why others are weak */
function FramesOf({ clipId, person }: { clipId: string; person: ThumbPerson }) {
  const [got, setGot] = useState<PersonFrames | null>(null)
  const [error, setError] = useState('')
  const [only, setOnly] = useState(false)
  useEffect(() => {
    if (!person.frames) return
    let live = true
    api<PersonFrames>(`/api/clips/${clipId}/thumbnail/people?who=${person.id}`).then(d => { if (live) setGot(d) }).catch(e => { if (live) setError(why(e)) })
    return () => { live = false }
  }, [clipId, person.id, person.frames])
  const head = <p className="text-[12.5px] font-bold">{person.auto ? 'The speaker' : 'This person'} through the whole clip</p>
  if (!person.frames) return <div className="flex flex-col gap-1">{head}<p className="text-[11.5px]" style={{ color: fg(0.6) }}>Press Make again to see every frame the tools looked at for them.</p></div>
  if (error) return <div className="flex flex-col gap-1">{head}<p className="text-[11.5px]" style={{ color: '#ff7a6b' }}>{error}</p></div>
  if (!got) return <div className="flex items-center gap-2 text-[11.5px]" style={{ color: fg(0.6) }}><Spinner />Loading their frames…</div>
  const used = got.items.filter(i => i[2]).length
  const shown = got.items.map((it, k) => [it, k] as const).filter(([it]) => !only || it[2])
  const ring = (m: number) => (m & FRAME_MARK.kept ? '#c8ff00' : m & FRAME_MARK.cut ? '#ffffff' : m & FRAME_MARK.tried ? '#4da3ff' : 'transparent')
  const dot = (c: string) => <span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ boxShadow: `inset 0 0 0 2px ${c}` }} />
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline gap-2">
        {head}
        <span className="text-[11px]" style={{ color: fg(0.55) }}>{got.items.length} frames</span>
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10.5px]" style={{ color: fg(0.7) }}>
        <span className="inline-flex items-center gap-1">{dot('#c8ff00')}On the cover</span>
        <span className="inline-flex items-center gap-1">{dot('#ffffff')}Cut out</span>
        <span className="inline-flex items-center gap-1">{dot('#4da3ff')}Best moment, tried</span>
        <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full" style={{ background: '#c8ff00' }} />Exact best frame</span>
        <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm" style={{ background: fg(0.25) }} />Faded: weak (hover for why)</span>
      </div>
      <div className="flex gap-1.5">
        {([[false, `All ${got.items.length}`], [true, `Used ${used}`]] as const).map(([v, name]) => (
          <button key={String(v)} type="button" onClick={() => setOnly(v)} className={`${BTN} h-7 px-2.5 text-[11px]`}
            style={{ border: `1px solid ${fg(0.14)}`, boxShadow: only === v ? 'inset 0 0 0 1.5px #c8ff00' : undefined }}>{name}</button>
        ))}
      </div>
      <div className="grid gap-1 max-h-[420px] overflow-y-auto pr-1" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${TILE}px, 1fr))` }}>
        {shown.map(([[t, score, mark, weak], k]) => {
          const reasons = FRAME_WHY.filter(([b]) => weak & b).map(([, w]) => w)
          const marks = [mark & FRAME_MARK.kept && 'on the cover', mark & FRAME_MARK.cut && 'cut out', mark & FRAME_MARK.tried && 'tried', mark & FRAME_MARK.exact && 'exact best frame'].filter(Boolean)
          const r = Math.floor(k / got.cols), c = k % got.cols
          return (
            <div key={k} title={`${clock(t)} · score ${score}${marks.length ? ` · ${marks.join(', ')}` : ''}${reasons.length ? ` · ${reasons.join(', ')}` : ''}`}
              className="relative rounded-md overflow-hidden" style={{ width: TILE, height: TILE, boxShadow: `inset 0 0 0 2px ${ring(mark)}`, opacity: weak && !mark ? 0.4 : 1 }}>
              <span className="absolute inset-[2px] rounded-[4px]" style={{ backgroundImage: `url(${got.sheet})`, backgroundSize: `${got.cols * (TILE - 4)}px auto`, backgroundPosition: `-${c * (TILE - 4)}px -${r * (TILE - 4)}px` }} />
              {mark & FRAME_MARK.exact ? <span className="absolute left-1 top-1 w-2 h-2 rounded-full" style={{ background: '#c8ff00' }} /> : null}
              <span className="absolute left-0 right-0 bottom-0 text-center text-[9px] font-semibold leading-[13px]" style={{ background: 'rgba(0,0,0,0.6)', color: '#fff' }}>{clock(t)}</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
