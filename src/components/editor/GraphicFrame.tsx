'use client'
/**
 * A pro edit's motion graphic shown live (overlays.graphic): the pro edit's own renderer (public/scenes/scenes.html,
 * the very page the export draws with — scripts/sync-scenes.mjs) in a frame over the preview, drawn at the playhead's
 * moment. Used while the graphic is picked or has been changed; otherwise the preview plays the graphic as drawn (its
 * video), which costs a phone nothing.
 *
 * The frame is sandboxed (scripts only, its own empty origin): the graphic's data comes from the browser and an icon is
 * laid in as markup — nothing in it can reach the editor, the account or its cookies.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { GraphicLayer, Overlay } from '@chai-cut/shared'
import scenesVersion from '../../../public/scenes/version.json'
import { liveTime, usePlayerStore } from '@/modules/player/store'
import { personMask } from '@/modules/captions/personMask'
import { sceneForPreview, pieceEdits, withPieceEdit, withPieceText, type PieceEdit } from '@/lib/shared/graphics'
import { graphicNeedMs, timedGraphic } from '@/lib/shared/graphicLibrary'
import { boxKey, placedOf, useGraphicBoxes, useGraphicPieces, NO_PIECES, type Placed } from '@/modules/editor/graphicBoxes'
import type { GraphicPiece } from '@/lib/shared/graphics'

/**
 * Each graphic drawn live, by its owner (an overlay's id, or "scene:<video>"): how the piece layer talks to its renderer —
 * a piece put where the pointer is at once (scene:place, no rebuild), typing in place (scene:type). The answers come
 * back through the frame's own listener to the handlers set here.
 */
interface LiveGraphic {
  post: (m: Record<string, unknown>) => void
  /** The frame takes the keyboard (typing in place) */
  focus: () => void
  /** Built again as it is saved (a change given up: typing cancelled) */
  rebuild: () => void
  placed?: (seq: number, edit: PieceEdit | null) => void
  typed?: (path: string, text: string, done: boolean, cancel: boolean, was: string) => void
}
const LIVE = new Map<string, LiveGraphic>()

/**
 * The renderer page, named by its version: it is cached a day (and used stale for a week while refreshed), and a reload
 * does not refresh a frame — a browser kept the page from before live editing, and A−/A+ and every drag did nothing
 * (user, 15 Dec 2026). A new version is a new address, fetched fresh.
 */
export const RENDERER_PAGE = `/scenes/scenes.html?v=${scenesVersion.renderer}`

let rendererVersion: Promise<string | null> | null = null
/** The renderer this website has (public/scenes/version.json): a graphic drawn with another may look a little different */
export function hostedRenderer(): Promise<string | null> {
  rendererVersion ??= fetch('/scenes/version.json').then(r => r.ok ? r.json() : null).then(j => (j?.renderer as string) ?? null).catch(() => null)
  return rendererVersion
}

interface Props {
  overlay: Overlay
  /** Told where the graphic shows (midway and through its time), once drawn — to pick it by */
  onBox?: (placed: Placed) => void
  /** Told when the renderer could not draw it (the preview then plays the graphic as drawn) */
  onError?: (message: string) => void
  /** Told once it shows (until then the graphic as drawn stays under it: no blank flash on picking it) */
  onReady?: () => void
  /** Its scene takes the overlay's length (false: a full-screen graphic's part — the scene runs across several parts) */
  timed?: boolean
  /** Report its pieces (useGraphicPieces) — while it is picked: each piece can be picked and changed on its own */
  pieces?: boolean
}

export function GraphicFrame({ overlay, onBox, onError, onReady, timed = true, pieces = false }: Props) {
  const wrap = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const [scale, setScale] = useState(0)
  const [loaded, setLoaded] = useState(false)
  const [rebuilt, setRebuilt] = useState(0)
  const ready = useRef<string | null>(null)
  // (typing in one of its pieces: the frame takes the pointer and the keys)
  const typing = useGraphicPieces(s => (s.owner === overlay.id ? s.typing : null))
  // (as long as its bar on the timeline: dragged longer, its scene runs longer — as the export will draw it)
  const spec = useMemo(() => (overlay.graphic ? (timed ? timedGraphic(overlay.graphic, graphicNeedMs(overlay)).spec : overlay.graphic.spec) : undefined),
    [overlay.graphic, overlay.start_ms, overlay.end_ms, overlay.source_offset_ms, timed])
  const W = Number(spec?.width) || 1080, H = Number(spec?.height) || 1920
  const cb = useRef({ onBox, onError, onReady }); cb.current = { onBox, onError, onReady }

  // the frame drawn at 1080 x 1920 (the export's size) and shrunk to the box: the same layout, line breaks and all
  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(() => setScale(el.clientWidth / W))
    ro.observe(el)
    setScale(el.clientWidth / W)
    return () => ro.disconnect()
  }, [W])

  const sceneT = () => Math.max(0, liveTime.get() - overlay.start_ms + (overlay.source_offset_ms ?? 0))
  const piecesRef = useRef(pieces); piecesRef.current = pieces
  const askMap = () => { if (ready.current) frame.current?.contentWindow?.postMessage({ type: 'scene:map', id: ready.current, t: sceneT() }, '*') }
  // (its pieces where they are now: asked again a moment after the playhead stops — they move as the graphic plays)
  useEffect(() => {
    if (!pieces) return
    let timer: ReturnType<typeof setTimeout> | null = null
    const off = liveTime.subscribe(() => {
      if (timer) clearTimeout(timer)
      if (usePlayerStore.getState().playing) { useGraphicPieces.getState().setPieces(overlay.id, []); return }
      timer = setTimeout(askMap, 220)
    })
    askMap()
    return () => { off(); if (timer) clearTimeout(timer) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pieces, overlay.id, overlay.start_ms])

  // the piece layer's line to this renderer
  useEffect(() => {
    const entry: LiveGraphic = {
      post: m => { if (ready.current) frame.current?.contentWindow?.postMessage({ ...m, id: ready.current, t: sceneT() }, '*') },
      focus: () => { frame.current?.focus(); frame.current?.contentWindow?.focus() },
      rebuild: () => setRebuilt(n => n + 1),
    }
    LIVE.set(overlay.id, entry)
    return () => { if (LIVE.get(overlay.id) === entry) LIVE.delete(overlay.id) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overlay.id])

  // the renderer's answers
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return
      const m = e.data as { type?: string; id?: string; box?: unknown; timeline?: unknown; message?: string }
      if (m?.type === 'scene:loaded') setLoaded(true)
      else if (m?.type === 'scene:ready') { ready.current = m.id ?? null; cb.current.onBox?.(placedOf(m.box, m.timeline)); cb.current.onReady?.(); if (piecesRef.current) askMap() }
      else if (m?.type === 'scene:map' && piecesRef.current) useGraphicPieces.getState().setPieces(overlay.id, (m as unknown as { pieces?: GraphicPiece[] }).pieces ?? [])
      else if (m?.type === 'scene:placed') {
        const r = m as unknown as { seq: number; edit: PieceEdit | null; pieces?: GraphicPiece[] }
        if (r.pieces) useGraphicPieces.getState().setPieces(overlay.id, r.pieces)
        LIVE.get(overlay.id)?.placed?.(r.seq, r.edit)
      } else if (m?.type === 'scene:typed') {
        const r = m as unknown as { path: string; text: string; was?: string; done: boolean; cancel: boolean; pieces?: GraphicPiece[] }
        if (r.pieces) useGraphicPieces.getState().setPieces(overlay.id, r.pieces)
        LIVE.get(overlay.id)?.typed?.(r.path, r.text, r.done, r.cancel, r.was ?? '')
      }
      else if (m?.type === 'scene:error') cb.current.onError?.(m.message ?? 'the graphic could not be drawn')
    }
    window.addEventListener('message', on)
    return () => window.removeEventListener('message', on)
  }, [])

  // built again whenever the graphic changes (a word typed, a colour picked), a moment after the last change
  useEffect(() => {
    if (!loaded || !spec) return
    const id = `${overlay.id}:${Date.now()}`
    const timer = setTimeout(() => {
      frame.current?.contentWindow?.postMessage({
        type: 'scene:setup', id, scene: sceneForPreview(spec), width: W, height: H,
        fontDir: `${window.location.origin}/caption-fonts`, t: sceneT(),
      }, '*')
    }, 120)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, spec, W, H, overlay.id, rebuilt])

  // drawn at the playhead's moment as it moves
  useEffect(() => {
    let raf = 0
    const draw = () => {
      raf = 0
      if (ready.current) frame.current?.contentWindow?.postMessage({ type: 'scene:frame', t: sceneT() }, '*')
    }
    const off = liveTime.subscribe(() => { if (!raf) raf = requestAnimationFrame(draw) })
    return () => { off(); if (raf) cancelAnimationFrame(raf) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overlay.start_ms, overlay.source_offset_ms])

  return (
    <div ref={wrap} style={{ position: 'absolute', inset: 0, overflow: 'hidden', pointerEvents: typing ? 'auto' : 'none' }}>
      <iframe
        ref={frame}
        src={RENDERER_PAGE}
        title="graphic"
        onLoad={() => setLoaded(true)}
        sandbox="allow-scripts"
        aria-hidden="true"
        tabIndex={-1}
        style={{
          position: 'absolute', left: 0, top: 0, width: W, height: H, border: 0, background: 'transparent',
          transform: `scale(${scale})`, transformOrigin: '0 0', pointerEvents: typing ? 'auto' : 'none', colorScheme: 'normal',
          visibility: scale ? 'visible' : 'hidden',
        }}
      />
    </div>
  )
}

/**
 * Measures, once the editor is open, where each pro edit graphic really is (useGraphicBoxes): one hidden renderer
 * frame, the graphics one after another (~50–100 ms each). Then a click on the preview picks the graphic under the
 * pointer, not whichever full-frame box lies on top. Only graphics not measured yet (or changed since); nothing saved.
 */
export function GraphicMeasurer({ overlays }: { overlays: Overlay[] }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [loaded, setLoaded] = useState(false)
  const boxes = useGraphicBoxes(s => s.boxes)
  const setBox = useGraphicBoxes(s => s.set)
  const busy = useRef<string | null>(null)
  const todo = overlays.filter(o => o.graphic?.spec && !(boxKey(o.id, o.graphic.spec) in boxes))
  const next = todo[0] ?? null
  const nextKey = next?.graphic?.spec ? boxKey(next.id, next.graphic.spec) : null

  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return
      const m = e.data as { type?: string; id?: string; box?: unknown; timeline?: unknown }
      if (m?.type === 'scene:loaded') setLoaded(true)
      else if ((m?.type === 'scene:ready' || m?.type === 'scene:error') && m.id && m.id === busy.current) {
        busy.current = null
        setBox(m.id, m.type === 'scene:ready' ? placedOf(m.box, m.timeline) : null)
      }
    }
    window.addEventListener('message', on)
    return () => window.removeEventListener('message', on)
  }, [setBox])

  useEffect(() => {
    if (!loaded || !next || !nextKey || busy.current === nextKey) return
    busy.current = nextKey
    const spec = next.graphic!.spec
    frame.current?.contentWindow?.postMessage({
      type: 'scene:setup', id: nextKey, scene: sceneForPreview(spec), width: Number(spec.width) || 1080, height: Number(spec.height) || 1920,
      fontDir: `${window.location.origin}/caption-fonts`, t: 0,
    }, '*')
    // (a renderer that never answers does not hold the rest up)
    const give = setTimeout(() => { if (busy.current === nextKey) { busy.current = null; setBox(nextKey, null) } }, 8000)
    return () => clearTimeout(give)
  }, [loaded, next, nextKey, setBox])

  if (!overlays.some(o => o.graphic?.spec)) return null
  return (
    <iframe ref={frame} src={RENDERER_PAGE} title="graphic measure" sandbox="allow-scripts" aria-hidden="true" tabIndex={-1}
      onLoad={() => setLoaded(true)}
      style={{ position: 'fixed', left: -12000, top: 0, width: 1080, height: 1920, border: 0, visibility: 'hidden', pointerEvents: 'none' }} />
  )
}

/**
 * The speaker laid back over graphics that sit behind them (graphic.behind: a big word behind the head): the preview's
 * own picture, cut to the person by the editor's person finder (modules/captions/personMask.ts — MediaPipe, the model
 * the export's behind.py uses), only the top part (a soft edge at 52–60 % of the height, as behind.py: captions lower
 * down stay in front). Sits above the behind graphics, under everything else.
 */
export function PersonOver({ source, z = 21 }: { source: React.RefObject<HTMLCanvasElement | null>; z?: number }) {
  const own = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let raf = 0
    const draw = () => {
      raf = 0
      const src = source.current, c = own.current
      if (!src || !c) return
      if (c.width !== src.width || c.height !== src.height) { c.width = src.width; c.height = src.height }
      const ctx = c.getContext('2d')!
      ctx.clearRect(0, 0, c.width, c.height)
      const m = personMask(src, liveTime.get())
      if (!m) return   // (no mask yet: the words stay in front, as the export would show them without one)
      ctx.globalCompositeOperation = 'source-over'
      ctx.drawImage(src, 0, 0)
      ctx.globalCompositeOperation = 'destination-in'
      ctx.drawImage(m, 0, 0, c.width, c.height)
      const fade = ctx.createLinearGradient(0, c.height * 0.52, 0, c.height * 0.60)
      fade.addColorStop(0, 'rgba(0,0,0,1)'); fade.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = fade
      ctx.fillRect(0, 0, c.width, c.height)
      ctx.globalCompositeOperation = 'source-over'
    }
    const kick = () => { if (!raf) raf = requestAnimationFrame(() => requestAnimationFrame(draw)) }
    const off = liveTime.subscribe(kick)
    kick()
    const again = setInterval(kick, 250)   // (paused: the person finder may still be loading)
    return () => { off(); clearInterval(again); if (raf) cancelAnimationFrame(raf) }
  }, [source])
  return <canvas ref={own} aria-hidden="true" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: z }} />
}

/**
 * The picked graphic's pieces over the preview, handled as the editor's own text and photos are: a press on a piece
 * picks it and drags it at once (its middle snaps to the frame's), its handles resize it — a word's side handles its
 * width, its corner its size; a card's eight handles its box — the round one turns it, ✕ hides it, a double-click on
 * words types in them right there (in their own font). While dragged, the renderer puts the piece where the pointer
 * wants it at once (scene:place: measured in its real layout, nothing rebuilt); let go, the change is kept
 * (withPieceEdit) and drawn the same way by the export.
 */
type Dir = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'
type Mode = 'move' | 'size' | 'scale' | Dir
const SNAP = 0.012
// (where each grip takes the pointer: corners a 22 px square round the corner, sides the whole edge 12 px thick — the
// visible marks were 10 px on a piece ~20 px tall on the preview, and a near miss moved or turned the piece instead)
const PIECE_HANDLES: Array<{ dir: Dir; hit: React.CSSProperties; cursor: string; bar?: 'h' | 'v' }> = [
  { dir: 'nw', hit: { top: -11, left: -11, width: 22, height: 22 }, cursor: 'nwse-resize' },
  { dir: 'n', hit: { top: -6, left: 11, right: 11, height: 12 }, cursor: 'ns-resize', bar: 'h' },
  { dir: 'ne', hit: { top: -11, right: -11, width: 22, height: 22 }, cursor: 'nesw-resize' },
  { dir: 'e', hit: { right: -6, top: 11, bottom: 11, width: 12 }, cursor: 'ew-resize', bar: 'v' },
  { dir: 'se', hit: { bottom: -11, right: -11, width: 22, height: 22 }, cursor: 'nwse-resize' },
  { dir: 's', hit: { bottom: -6, left: 11, right: 11, height: 12 }, cursor: 'ns-resize', bar: 'h' },
  { dir: 'sw', hit: { bottom: -11, left: -11, width: 22, height: 22 }, cursor: 'nesw-resize' },
  { dir: 'w', hit: { left: -6, top: 11, bottom: 11, width: 12 }, cursor: 'ew-resize', bar: 'v' },
]
/** A handle: a bigger see-through area that takes the pointer, the white mark in its middle */
function Grip({ hit, cursor, label, title, onDown, mark }: {
  hit: React.CSSProperties; cursor: string; label: string; title?: string; onDown: (e: React.MouseEvent) => void; mark: React.CSSProperties
}) {
  return (
    <span data-handle="1" aria-label={label} title={title} onMouseDown={onDown}
      style={{ position: 'absolute', ...hit, cursor, pointerEvents: 'auto', zIndex: 2, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <span style={{ background: '#ffffff', border: '2px solid #111', borderRadius: 3, boxSizing: 'border-box', pointerEvents: 'none', flex: 'none', ...mark }} />
    </span>
  )
}
const normDeg = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180
/** The click a drag ends with (fired on whatever is under both ends — the preview, which lets go of what is picked) swallowed */
function swallowClick() {
  const stop = (ev: MouseEvent) => { ev.stopPropagation(); ev.preventDefault() }
  window.addEventListener('click', stop, { capture: true, once: true })
  setTimeout(() => window.removeEventListener('click', stop, true), 0)
}
/** The keys back to the editor (after typing in a graphic its frame kept them: Delete, Space went nowhere) */
function keysBack() {
  const a = document.activeElement as HTMLElement | null
  if (a?.tagName === 'IFRAME') a.blur()
}

export function PieceLayer({ owner, graphic, onChange, frame = [0, 0, 1, 1], onGuides }: {
  /** The graphic's owner (the overlay's id, or "scene:<video>") — as its GraphicFrame has it */
  owner: string
  graphic: GraphicLayer
  onChange: (g: GraphicLayer) => void
  /** Where this layer sits in the preview (0–1: x, y, w, h) — to snap a piece's middle onto the frame's */
  frame?: [number, number, number, number]
  /** The preview's centre guides, shown while snapped */
  onGuides?: (g: { v?: number; h?: number } | null) => void
}) {
  const wrap = useRef<HTMLDivElement>(null)
  const pieces = useGraphicPieces(s => (s.owner === owner ? s.pieces : NO_PIECES))
  const picked = useGraphicPieces(s => (s.owner === owner ? s.picked : null))
  const typing = useGraphicPieces(s => (s.owner === owner ? s.typing : null))
  const pick = useGraphicPieces(s => s.pick)
  const [busy, setBusy] = useState<Mode | 'turn' | null>(null)
  const [turnShown, setTurnShown] = useState<number | null>(null)
  const g = useRef(graphic); g.current = graphic
  const change = useRef(onChange); change.current = onChange

  // the keys, while a piece is picked: Delete hides it, Esc lets it go (not the whole graphic)
  useEffect(() => {
    if (!picked || typing) return
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t?.closest('input, textarea, select, [contenteditable="true"], [contenteditable="plaintext-only"]') || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault(); e.stopImmediatePropagation()
        change.current(withPieceEdit(g.current, picked, { hidden: true })); pick(owner, null)
      } else if (e.key === 'Escape') {
        e.preventDefault(); e.stopImmediatePropagation(); pick(owner, null)
      } else if (e.key === '+' || e.key === '=' || e.key === '-' || e.key === '_') {
        const piece = useGraphicPieces.getState().pieces.find(x => x.path === picked)
        if (piece) { e.preventDefault(); e.stopImmediatePropagation(); stepRef.current(piece, e.key === '-' || e.key === '_' ? 1 / 1.1 : 1.1) }
      } else if (e.key === 'Enter') {
        const piece = useGraphicPieces.getState().pieces.find(x => x.path === picked)
        if (piece?.kind === 'text') { e.preventDefault(); e.stopImmediatePropagation(); startTyping(piece.path) }
      }
    }
    window.addEventListener('keydown', on, true)
    return () => window.removeEventListener('keydown', on, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked, typing, owner])

  // typing in place: the words kept when done (Enter, a click away), the piece as it was when given up (Esc)
  useEffect(() => {
    const live = LIVE.get(owner)
    if (!live) return
    live.typed = (path, text, done, cancel, was) => {
      if (!done) return
      useGraphicPieces.getState().setTyping(owner, null)
      keysBack()
      if (cancel) { live.rebuild(); return }
      // (the words before typing, as the renderer had them: the piece map already shows the new ones)
      const before = (was || pieceEdits(g.current)[path]?.text || '').replace(/\s+/g, ' ').trim()
      if (!text.trim()) { live.rebuild(); return }   // (emptied: no words is not a change — it goes back)
      if (text.trim() !== before) change.current(withPieceText(g.current, { path, text: before }, text.trim()))
    }
    return () => { if (live.typed) live.typed = undefined }
  })

  function startTyping(path: string) {
    const live = LIVE.get(owner)
    if (!live) return
    useGraphicPieces.getState().setTyping(owner, path)
    live.focus()
    live.post({ type: 'scene:type', path })
  }

  /** A drag: the piece put where the pointer wants it, live (one ask per frame), kept when let go */
  function begin(e: React.MouseEvent, piece: GraphicPiece, mode: Mode) {
    if (e.button !== 0) return
    e.stopPropagation(); e.preventDefault()
    keysBack()
    if (picked !== piece.path) pick(owner, piece.path)
    const live = LIVE.get(owner), box = wrap.current
    if (!live || !box) return
    const bw = box.clientWidth || 1, bh = box.clientHeight || 1
    const sx = e.clientX, sy = e.clientY
    const [x0, y0, w0, h0] = piece.rect
    const base: PieceEdit = { ...(pieceEdits(g.current)[piece.path] ?? {}) }
    const f0 = base.font_size ?? piece.font_size, s0 = base.scale ?? 1
    let moved = false, seq = 0, sent = 0, raf = 0, ending = false, latest: PieceEdit | null = null
    let next: { edit: PieceEdit; want: Record<string, number> | null } | null = null
    const flush = () => { raf = 0; if (next) { sent = ++seq; live.post({ type: 'scene:place', path: piece.path, edit: next.edit, want: next.want, seq }); next = null } }
    const send = (edit: PieceEdit, want: Record<string, number> | null) => { next = { edit, want }; if (!raf) raf = requestAnimationFrame(flush) }
    const finish = () => {
      live.placed = undefined
      setBusy(null)
      if (latest) change.current(withPieceEdit(g.current, piece.path, latest))
    }
    live.placed = (n, edit) => { if (edit) latest = edit; if (ending && n === sent) finish() }
    const move = (ev: MouseEvent) => {
      const dx = (ev.clientX - sx) / bw, dy = (ev.clientY - sy) / bh
      if (!moved && Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) < 3) return
      if (!moved) { moved = true; setBusy(mode) }
      if (mode === 'move') {
        let x = x0 + dx, y = y0 + dy
        // its middle onto the frame's (the frame's middle, in this layer's own share)
        const mx = (0.5 - frame[0]) / frame[2], my = (0.5 - frame[1]) / frame[3]
        const onV = Math.abs(x + w0 / 2 - mx) < SNAP / frame[2], onH = Math.abs(y + h0 / 2 - my) < SNAP / frame[3]
        if (onV && !ev.altKey) x = mx - w0 / 2
        if (onH && !ev.altKey) y = my - h0 / 2
        onGuides?.(onV || onH ? { ...(onV ? { v: 0.5 } : {}), ...(onH ? { h: 0.5 } : {}) } : null)
        send(base, { x, y })
      } else if (mode === 'size' || mode === 'scale') {
        // (a word's corner: its size; an icon's: its scale — from the top-left corner, as the editor's text grows)
        const k = Math.max(0.15, Math.max((w0 + dx) / w0, (h0 + dy) / h0))
        const edit = mode === 'size' ? { ...base, font_size: Math.max(6, Math.min(700, Math.round(f0 * k))) } : { ...base, scale: Math.max(0.2, Math.min(5, Math.round(s0 * k * 100) / 100)) }
        send(edit, { x: x0, y: y0 })
      } else {
        let x = x0, y = y0, w = w0, h = h0
        const min = 0.01
        if (mode.includes('e')) w = Math.max(min, w0 + dx)
        if (mode.includes('s')) h = Math.max(min, h0 + dy)
        if (mode.includes('w')) { w = Math.max(min, w0 - dx); x = x0 + w0 - w }
        if (mode.includes('n')) { h = Math.max(min, h0 - dy); y = y0 + h0 - h }
        const want: Record<string, number> = { x, y }
        if (mode.includes('e') || mode.includes('w')) want.w = w
        if (mode.includes('n') || mode.includes('s')) want.h = h
        send(base, want)
      }
    }
    const up = () => {
      window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up)
      onGuides?.(null)
      if (!moved) { live.placed = undefined; return }
      swallowClick()
      ending = true
      if (raf) { cancelAnimationFrame(raf); flush() }
      if (sent === 0) { live.placed = undefined; setBusy(null); return }
      // (the last answer keeps it; a renderer that never answers doesn't hold the change for ever)
      setTimeout(() => { if (live.placed) finish() }, 700)
    }
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up)
  }

  /** Bigger or smaller in one press (A+ / A−, or the + and − keys): a word's size, an icon's scale, a box's width and
   *  height — its top-left corner staying where it is; put live by the renderer, then kept */
  function step(piece: GraphicPiece, k: number) {
    const live = LIVE.get(owner)
    if (!live) return
    keysBack()
    const base: PieceEdit = { ...(pieceEdits(g.current)[piece.path] ?? {}) }
    const [x0, y0, w0, h0] = piece.rect
    let edit: PieceEdit = base, want: Record<string, number> = { x: x0, y: y0 }
    if (piece.kind === 'text') edit = { ...base, font_size: Math.max(6, Math.min(700, Math.round((base.font_size ?? piece.font_size) * k))) }
    else if (piece.kind === 'icon') edit = { ...base, scale: Math.max(0.2, Math.min(5, Math.round((base.scale ?? 1) * k * 100) / 100)) }
    else want = { x: x0, y: y0, w: w0 * k, h: h0 * k }
    const seq = Date.now()
    let kept = false
    const keep = (e: PieceEdit | null) => { if (kept) return; kept = true; live.placed = undefined; if (e) change.current(withPieceEdit(g.current, piece.path, e)) }
    live.placed = (n, e) => { if (n === seq) keep(e) }
    live.post({ type: 'scene:place', path: piece.path, edit, want, seq })
    setTimeout(() => keep(piece.kind === 'text' || piece.kind === 'icon' ? edit : null), 700)
  }
  const stepRef = useRef(step); stepRef.current = step

  /** The round handle: turned round its middle (snaps square near 0/90°, Shift: 15° steps) */
  function turn(e: React.MouseEvent, piece: GraphicPiece) {
    e.stopPropagation(); e.preventDefault()
    keysBack()
    const live = LIVE.get(owner), box = wrap.current
    if (!live || !box) return
    const r = box.getBoundingClientRect()
    const cx = r.left + (piece.rect[0] + piece.rect[2] / 2) * r.width, cy = r.top + (piece.rect[1] + piece.rect[3] / 2) * r.height
    const a0 = Math.atan2(e.clientY - cy, e.clientX - cx)
    const base: PieceEdit = { ...(pieceEdits(g.current)[piece.path] ?? {}) }
    const r0 = base.rotate ?? 0
    let last: number | null = null, raf = 0
    setBusy('turn')
    const move = (ev: MouseEvent) => {
      let deg = normDeg(r0 + ((Math.atan2(ev.clientY - cy, ev.clientX - cx) - a0) * 180) / Math.PI)
      if (ev.shiftKey) deg = normDeg(Math.round(deg / 15) * 15)
      else { const sq = Math.round(deg / 90) * 90; if (Math.abs(deg - sq) < 4) deg = normDeg(sq) }
      last = Math.round(deg * 10) / 10
      setTurnShown(last)
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; live.post({ type: 'scene:place', path: piece.path, edit: { ...base, rotate: last ?? 0 }, want: null, seq: 0 }) })
    }
    const up = () => {
      window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up)
      swallowClick()
      setBusy(null); setTurnShown(null)
      if (last !== null) change.current(withPieceEdit(g.current, piece.path, { rotate: last || undefined }))
    }
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up)
  }

  if (typing) return null   // (the frame takes the pointer: a click in the words puts the cursor there)
  // (smallest on top: a word inside a card is picked before the card)
  const order = [...pieces].sort((a, b) => b.rect[2] * b.rect[3] - a.rect[2] * a.rect[3])
  const handle = (extra: React.CSSProperties): React.CSSProperties => ({
    position: 'absolute', width: 10, height: 10, background: '#ffffff', border: '2px solid #111', borderRadius: 3, boxSizing: 'border-box', pointerEvents: 'auto', zIndex: 2, ...extra,
  })
  return (
    <div ref={wrap} data-piece-layer style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 5 }}>
      {order.map(x => {
        const on = x.path === picked
        const [l, t, w, h] = x.rect
        const isText = x.kind === 'text'
        return (
          <div key={x.path} data-piece={x.path} title={on ? (isText ? 'Drag to move · double-click to type' : 'Drag to move') : (x.text || KIND_LABEL[x.kind])}
            onMouseDown={e => begin(e, x, 'move')}
            onClick={e => e.stopPropagation()}
            onDoubleClick={e => { e.stopPropagation(); if (isText) startTyping(x.path) }}
            style={{ position: 'absolute', left: `${l * 100}%`, top: `${t * 100}%`, width: `${w * 100}%`, height: `${h * 100}%`, pointerEvents: 'auto',
              cursor: 'move', boxSizing: 'border-box', userSelect: 'none',
              transform: x.rotate ? `rotate(${x.rotate}deg)` : undefined,
              border: `1.5px solid ${on ? '#ffffff' : 'transparent'}`, borderRadius: 3,
              boxShadow: on ? '0 0 0 1px rgba(0,0,0,0.35), 0 0 0 3px rgba(255,255,255,0.12)' : undefined,
              background: on && !busy ? 'rgba(255,255,255,0.06)' : 'transparent', zIndex: on ? 3 : undefined }}
            onMouseEnter={e => { if (!on) e.currentTarget.style.border = '1.5px dashed rgba(255,255,255,0.75)' }}
            onMouseLeave={e => { if (!on) e.currentTarget.style.border = '1.5px solid transparent' }}>
            {on && busy !== 'move' && <>
              {isText && (['w', 'e'] as const).map(d => (
                <Grip key={d} label={`Width (${d === 'w' ? 'left' : 'right'} side)`} title="Drag to make the words' box wider or narrower"
                  onDown={e => begin(e, x, d)} cursor="ew-resize" hit={{ top: 0, bottom: 0, [d === 'w' ? 'left' : 'right']: -7, width: 14 }} mark={{ width: 7, height: 20 }} />
              ))}
              {(isText || x.kind === 'icon') && <Grip label={isText ? 'Text size' : 'Size'} title={isText ? 'Drag to make the words bigger or smaller' : 'Drag to make it bigger or smaller'}
                onDown={e => begin(e, x, isText ? 'size' : 'scale')} cursor="nwse-resize" hit={{ bottom: -14, right: -14, width: 28, height: 28 }} mark={{ width: 14, height: 14 }} />}
              {(x.kind === 'box' || x.kind === 'shape') && PIECE_HANDLES.map(hd => (
                <Grip key={hd.dir} label={`Resize ${hd.dir}`} onDown={e => begin(e, x, hd.dir)} cursor={hd.cursor} hit={hd.hit}
                  mark={hd.bar === 'h' ? { width: 20, height: 7 } : hd.bar === 'v' ? { width: 7, height: 20 } : { width: 11, height: 11 }} />
              ))}
              {/* (the round handle under the piece, the bar of buttons over it: on a thin line of words they sat on the
                  corner handle and on the words above — the corner could not be grabbed, user 15 Dec 2026) */}
              <span data-handle="1" aria-label="Rotate" title="Drag to turn it (Shift: 15° steps) · double-click to straighten"
                onMouseDown={e => turn(e, x)}
                onDoubleClick={e => { e.stopPropagation(); change.current(withPieceEdit(g.current, x.path, { rotate: undefined })) }}
                style={handle({ ...(t < 0.08 ? { bottom: 'calc(100% + 36px)' } : { top: 'calc(100% + 10px)' }), left: '50%', marginLeft: -9, width: 18, height: 18, borderRadius: '50%', cursor: 'grab', display: 'flex', alignItems: 'center', justifyContent: 'center' })}>
                <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="#111" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M20 11a8 8 0 10-2.3 5.7" /><path d="M20 4v7h-7" />
                </svg>
              </span>
              <div data-piece-tools data-handle="1" onMouseDown={e => { e.stopPropagation(); e.preventDefault() }} onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}
                style={{ position: 'absolute', left: '50%', ...(t < 0.08 ? { top: 'calc(100% + 8px)' } : { bottom: 'calc(100% + 8px)' }),
                  transform: `translateX(-50%)${x.rotate ? ` rotate(${-x.rotate}deg)` : ''}`, display: 'flex', alignItems: 'center', gap: 2, padding: 3,
                  background: '#111', border: '1px solid rgba(255,255,255,0.25)', borderRadius: 8, boxShadow: '0 4px 14px rgba(0,0,0,0.45)', pointerEvents: 'auto', zIndex: 4, whiteSpace: 'nowrap' }}>
                {([[1 / 1.1, isText ? 'A−' : '−', isText ? 'Smaller words (−)' : 'Smaller (−)'], [1.1, isText ? 'A+' : '+', isText ? 'Bigger words (+)' : 'Bigger (+)']] as const).map(([k, label, tip]) => (
                  <button key={label} type="button" aria-label={tip} title={tip} onClick={e => { e.stopPropagation(); step(x, k) }}
                    style={{ minWidth: 30, height: 24, padding: '0 6px', borderRadius: 5, border: 0, background: 'rgba(255,255,255,0.1)', color: '#fff', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>{label}</button>
                ))}
                <button type="button" aria-label="Hide this piece" title="Hide this piece (Delete) — show it again from the Graphic panel"
                  onClick={e => { e.stopPropagation(); change.current(withPieceEdit(g.current, x.path, { hidden: true })); pick(owner, null) }}
                  style={{ width: 24, height: 24, borderRadius: 5, border: 0, background: '#ef4444', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', padding: 0, marginLeft: 2 }}>
                  <svg width="8" height="8" viewBox="0 0 8 8" fill="none"><path d="M1 1l6 6M7 1L1 7" stroke="white" strokeWidth="1.4" strokeLinecap="round" /></svg>
                </button>
              </div>
            </>}
            {on && turnShown !== null && (
              <span style={{ position: 'absolute', top: 'calc(100% + 32px)', left: '50%', transform: `translateX(-50%) rotate(${-(x.rotate ?? 0)}deg)`, whiteSpace: 'nowrap',
                background: '#111', color: '#fff', fontSize: 10, fontWeight: 700, padding: '1px 5px', borderRadius: 4, pointerEvents: 'none' }}>{Math.round(turnShown)}°</span>
            )}
          </div>
        )
      })}
    </div>
  )
}
const KIND_LABEL: Record<GraphicPiece['kind'], string> = { box: 'Box', text: 'Words', icon: 'Icon', shape: 'Shape' }
