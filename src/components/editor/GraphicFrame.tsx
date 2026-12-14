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
import type { Overlay } from '@chai-cut/shared'
import { liveTime, usePlayerStore } from '@/modules/player/store'
import { personMask } from '@/modules/captions/personMask'
import { sceneForPreview, pieceEdits, type PieceEdit } from '@/lib/shared/graphics'
import { graphicNeedMs, timedGraphic } from '@/lib/shared/graphicLibrary'
import { boxKey, placedOf, useGraphicBoxes, useGraphicPieces, NO_PIECES, type Placed } from '@/modules/editor/graphicBoxes'
import type { GraphicPiece } from '@/lib/shared/graphics'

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
  const ready = useRef<string | null>(null)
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

  // the renderer's answers
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return
      const m = e.data as { type?: string; id?: string; box?: unknown; timeline?: unknown; message?: string }
      if (m?.type === 'scene:loaded') setLoaded(true)
      else if (m?.type === 'scene:ready') { ready.current = m.id ?? null; cb.current.onBox?.(placedOf(m.box, m.timeline)); cb.current.onReady?.(); if (piecesRef.current) askMap() }
      else if (m?.type === 'scene:map' && piecesRef.current) useGraphicPieces.getState().setPieces(overlay.id, (m as unknown as { pieces?: GraphicPiece[] }).pieces ?? [])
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
  }, [loaded, spec, W, H, overlay.id])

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
    <div ref={wrap} style={{ position: 'absolute', inset: 0, overflow: 'hidden', pointerEvents: 'none' }}>
      <iframe
        ref={frame}
        src="/scenes/scenes.html"
        title="graphic"
        onLoad={() => setLoaded(true)}
        sandbox="allow-scripts"
        aria-hidden="true"
        tabIndex={-1}
        style={{
          position: 'absolute', left: 0, top: 0, width: W, height: H, border: 0, background: 'transparent',
          transform: `scale(${scale})`, transformOrigin: '0 0', pointerEvents: 'none', colorScheme: 'normal',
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
    <iframe ref={frame} src="/scenes/scenes.html" title="graphic measure" sandbox="allow-scripts" aria-hidden="true" tabIndex={-1}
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
 * The picked graphic's pieces over the preview: a click picks one (outlined), dragged it moves, its edges and corner
 * resize it — each change is a piece edit (withPieceEdit), drawn live and by the export the same way.
 */
export function PieceLayer({ overlay, onEdit }: { overlay: Overlay; onEdit: (path: string, patch: PieceEdit) => void }) {
  const wrap = useRef<HTMLDivElement>(null)
  const pieces = useGraphicPieces(s => (s.owner === overlay.id ? s.pieces : NO_PIECES))
  const picked = useGraphicPieces(s => (s.owner === overlay.id ? s.picked : null))
  const pick = useGraphicPieces(s => s.pick)
  const edits = pieceEdits(overlay.graphic)
  const W = Number(overlay.graphic?.spec?.width) || 1080
  /** Pointer moves → frame px (the preview is the frame shrunk) */
  function drag(e: React.MouseEvent, path: string, mode: 'move' | 'w' | 'h' | 'wh') {
    e.stopPropagation(); e.preventDefault()
    const px = (wrap.current?.clientWidth ?? 1) / W
    const sx = e.clientX, sy = e.clientY
    const was = edits[path] ?? {}, piece = pieces.find(p => p.path === path)
    const baseW = was.w ?? piece?.w ?? 0, baseH = was.h ?? piece?.h ?? 0
    let last = 0
    const move = (ev: MouseEvent) => {
      const dx = (ev.clientX - sx) / px, dy = (ev.clientY - sy) / px
      if (Math.abs(dx) + Math.abs(dy) < 2 || performance.now() - last < 60) return
      last = performance.now()
      if (mode === 'move') onEdit(path, { dx: Math.round((was.dx ?? 0) + dx), dy: Math.round((was.dy ?? 0) + dy) })
      else onEdit(path, { ...(mode !== 'h' ? { w: Math.max(8, Math.round(baseW + dx)) } : {}), ...(mode !== 'w' ? { h: Math.max(8, Math.round(baseH + dy)) } : {}) })
    }
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up) }
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up)
  }
  // (smallest on top: a word inside a card is picked before the card)
  const order = [...pieces].sort((a, b) => b.rect[2] * b.rect[3] - a.rect[2] * a.rect[3])
  return (
    <div ref={wrap} data-piece-layer style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 5 }}>
      {order.map(p => {
        const on = p.path === picked
        const [x, y, w, h] = p.rect
        return (
          <div key={p.path} title={p.text || p.kind}
            onMouseDown={e => { if (on) drag(e, p.path, 'move'); else { e.stopPropagation(); pick(overlay.id, p.path) } }}
            style={{ position: 'absolute', left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%`, pointerEvents: 'auto',
              cursor: on ? 'move' : 'pointer', outline: on ? '2px solid #C8FF00' : '1px dashed rgba(200,255,0,0.0)', outlineOffset: 1 }}
            onMouseEnter={e => { if (!on) (e.currentTarget.style.outline = '1px dashed rgba(200,255,0,0.7)') }}
            onMouseLeave={e => { if (!on) (e.currentTarget.style.outline = '1px dashed rgba(200,255,0,0)') }}>
            {on && ([['w', { right: -5, top: '50%', marginTop: -5, cursor: 'ew-resize' }], ['h', { bottom: -5, left: '50%', marginLeft: -5, cursor: 'ns-resize' }],
              ['wh', { right: -5, bottom: -5, cursor: 'nwse-resize' }]] as const).map(([m, st]) => (
              <span key={m} onMouseDown={e => drag(e, p.path, m)}
                style={{ position: 'absolute', width: 10, height: 10, background: '#C8FF00', border: '1px solid #0B0B0E', borderRadius: 2, ...st }} />
            ))}
          </div>
        )
      })}
    </div>
  )
}
