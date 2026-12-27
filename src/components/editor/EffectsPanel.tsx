'use client'
/**
 * Effects & styles: the pro edit's motion graphics for any project (lib/shared/graphicLibrary.ts). Pick a style and a
 * look — it plays here as it will look — then add it at the playhead; it opens in the Graphic panel to put your words in.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { GRAPHIC_STYLES, newGraphic, type GraphicLook, type GraphicStyle } from '@/lib/shared/graphicLibrary'
import { sceneForPreview } from '@/lib/shared/graphics'
import type { GraphicScene } from '@chai-cut/shared'
import { RENDERER_PAGE } from './GraphicFrame'

let looksMemo: Promise<Record<string, GraphicLook>> | null = null
export function graphicLooks(): Promise<Record<string, GraphicLook>> {
  looksMemo ??= fetch('/scenes/looks.json').then(r => (r.ok ? r.json() : { looks: {} })).then(j => (j?.looks ?? {}) as Record<string, GraphicLook>).catch(() => ({}))
  return looksMemo
}

/** The scene playing on a loop in a small sandboxed renderer (the same page the editor and the export draw with) */
export function LoopPreview({ scene, width = 180 }: { scene: GraphicScene; width?: number }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [loaded, setLoaded] = useState(false)
  const ready = useRef<string | null>(null)
  const W = Number(scene.width) || 1080, H = Number(scene.height) || 1920
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return
      const m = e.data as { type?: string; id?: string }
      if (m?.type === 'scene:loaded') setLoaded(true)
      else if (m?.type === 'scene:ready') ready.current = m.id ?? null
    }
    window.addEventListener('message', on)
    return () => window.removeEventListener('message', on)
  }, [])
  useEffect(() => {
    if (!loaded) return
    ready.current = null
    const id = String(Date.now())
    frame.current?.contentWindow?.postMessage({ type: 'scene:setup', id, scene: sceneForPreview(scene), width: W, height: H,
      fontDir: `${window.location.origin}/caption-fonts`, t: 0 }, '*')
    const t0 = performance.now(), dur = Number(scene.duration_ms) || 3000
    let raf = 0
    const tick = (now: number) => {
      // (played through, a short rest, again)
      const t = (now - t0) % (dur + 700)
      if (ready.current) frame.current?.contentWindow?.postMessage({ type: 'scene:frame', t: Math.min(t, dur - 1) }, '*')
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [loaded, scene, W, H])
  const scale = width / W
  return (
    <div style={{ position: 'relative', width, height: H * scale, overflow: 'hidden', borderRadius: 10,
      background: 'linear-gradient(160deg, #3a4350, #1c2026)' }}>
      <iframe ref={frame} src={RENDERER_PAGE} title="style preview" sandbox="allow-scripts" aria-hidden="true" tabIndex={-1}
        onLoad={() => setLoaded(true)}
        style={{ position: 'absolute', left: 0, top: 0, width: W, height: H, border: 0, transform: `scale(${scale})`, transformOrigin: '0 0', pointerEvents: 'none' }} />
    </div>
  )
}

/** A graphic already in the video (on top, or a full-screen / split one in its parts) */
export interface GraphicInVideo { kind: 'overlay' | 'scene'; id: string; name: string; start_ms: number; end_ms: number; behind: boolean
  /** (a full-screen part's graphic) it shares the screen with the speaker */
  split?: boolean }

interface Props {
  /** The look this project's graphics already use (a pro edit's), to match */
  matchLook: { id: string | null; look: GraphicLook } | null
  onAdd: (graphic: ReturnType<typeof newGraphic>, ms: number, style: GraphicStyle) => void
  /** The graphics already in the video — each opens in the Graphic panel */
  inVideo?: GraphicInVideo[]
  onEdit?: (g: GraphicInVideo) => void
  /** Simple Pro mode (spec 008 stage 4): the video's own graphics only — no library to add from */
  simple?: boolean
}

const clock = (ms: number) => { const s = Math.max(0, Math.round(ms / 100) / 10); return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}` }

export function EffectsPanel({ matchLook, onAdd, inVideo = [], onEdit, simple = false }: Props) {
  const [looks, setLooks] = useState<Record<string, GraphicLook>>({})
  useEffect(() => { void graphicLooks().then(setLooks) }, [])
  const [styleId, setStyleId] = useState(GRAPHIC_STYLES[0].id)
  const [lookId, setLookId] = useState<string>(matchLook ? 'match' : 'cyan_midnight')
  const style = GRAPHIC_STYLES.find(s => s.id === styleId) ?? GRAPHIC_STYLES[0]
  const look: GraphicLook | null = lookId === 'match' ? matchLook?.look ?? null : looks[lookId] ?? null
  const preview = useMemo(() => (look ? newGraphic(style, look, lookId === 'match' ? String(matchLook?.id ?? 'match') : lookId) : null), [style, look, lookId, matchLook])
  const groups = [...new Set(GRAPHIC_STYLES.map(s => s.group))]
  const lookIds = [...(matchLook ? ['match'] : []), ...Object.keys(looks)]

  if (simple) return (
    <div className="flex flex-col gap-3 p-4" data-effects-panel data-simple>
      <p className="text-xs" style={{ color: 'rgb(var(--ed-fg) / 0.55)' }}>Click one to change its words or colours, or to remove it. You can also click it on the video.</p>
      {inVideo.length && onEdit ? (
        <div className="flex flex-col gap-1" data-graphics-in-video>
          {inVideo.map(g => (
            <button key={`${g.kind}:${g.id}`} type="button" onClick={() => onEdit(g)}
              className="flex items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-sm"
              style={{ background: 'rgb(var(--ed-fg) / 0.05)', border: '1px solid rgb(var(--ed-fg) / 0.1)', color: 'rgb(var(--ed-fg))' }}>
              <span className="truncate">{g.name}{g.kind === 'scene' ? (g.split ? ' · split screen' : ' · full screen') : g.behind ? ' · behind you' : ''}</span>
              <span className="shrink-0 text-xs tabular-nums" style={{ color: 'rgb(var(--ed-fg) / 0.5)' }}>{clock(g.start_ms)}</span>
            </button>
          ))}
        </div>
      ) : <p className="text-sm" style={{ color: 'rgb(var(--ed-fg) / 0.6)' }}>This video has no graphics.</p>}
    </div>
  )
  return (
    <div className="flex flex-col gap-4 p-4" data-effects-panel>
      {inVideo.length > 0 && onEdit && (
        <div className="flex flex-col gap-1.5" data-graphics-in-video>
          <p className="text-[11px] uppercase tracking-wide" style={{ color: 'rgb(var(--ed-fg) / 0.5)' }}>In this video · {inVideo.length}</p>
          <div className="flex flex-col gap-1 max-h-56 overflow-y-auto">
            {inVideo.map(g => (
              <button key={`${g.kind}:${g.id}`} type="button" onClick={() => onEdit(g)}
                className="flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs"
                style={{ background: 'rgb(var(--ed-fg) / 0.05)', border: '1px solid rgb(var(--ed-fg) / 0.1)', color: 'rgb(var(--ed-fg))' }}>
                <span className="truncate">{g.name}{g.kind === 'scene' ? ' · full screen' : g.behind ? ' · behind you' : ''}</span>
                <span className="shrink-0 tabular-nums" style={{ color: 'rgb(var(--ed-fg) / 0.5)' }}>{clock(g.start_ms)} · Edit</span>
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="flex gap-3 items-start">
        {preview ? <LoopPreview scene={preview.spec} width={150} /> : <div style={{ width: 150, height: 267, borderRadius: 10, background: '#222' }} />}
        <div className="flex flex-col gap-2 min-w-0">
          <p className="text-sm font-semibold" style={{ color: 'rgb(var(--ed-fg))' }}>{style.name}</p>
          <p className="text-xs" style={{ color: 'rgb(var(--ed-fg) / 0.6)' }}>{style.hint}</p>
          <button type="button" disabled={!preview}
            className="mt-1 rounded-md px-3 py-1.5 text-sm font-semibold"
            style={{ background: '#C8FF00', color: '#0B0B0E', opacity: preview ? 1 : 0.5 }}
            onClick={() => preview && onAdd(preview, style.ms, style)}>
            Add at playhead
          </button>
          <p className="text-[11px]" style={{ color: 'rgb(var(--ed-fg) / 0.5)' }}>Then change its words and colours in the panel that opens.</p>
        </div>
      </div>

      {groups.map(g => (
        <div key={g} className="flex flex-col gap-1.5">
          <p className="text-[11px] uppercase tracking-wide" style={{ color: 'rgb(var(--ed-fg) / 0.5)' }}>{g}</p>
          <div className="grid grid-cols-2 gap-1.5">
            {GRAPHIC_STYLES.filter(s => s.group === g).map(s => (
              <button key={s.id} type="button" onClick={() => setStyleId(s.id)} aria-pressed={s.id === styleId}
                className="rounded-md px-2.5 py-2 text-left text-xs"
                style={{ background: s.id === styleId ? 'rgb(200 255 0 / 0.14)' : 'rgb(var(--ed-fg) / 0.05)',
                  border: `1px solid ${s.id === styleId ? 'rgb(200 255 0 / 0.6)' : 'rgb(var(--ed-fg) / 0.1)'}`, color: 'rgb(var(--ed-fg))' }}>
                {s.name}
              </button>
            ))}
          </div>
        </div>
      ))}

      <div className="flex flex-col gap-1.5">
        <p className="text-[11px] uppercase tracking-wide" style={{ color: 'rgb(var(--ed-fg) / 0.5)' }}>Look</p>
        <div className="grid grid-cols-2 gap-1.5">
          {lookIds.map(id => {
            const l = id === 'match' ? matchLook?.look : looks[id]
            const pal = (l?.palette ?? {}) as Record<string, string>
            return (
              <button key={id} type="button" onClick={() => setLookId(id)} aria-pressed={id === lookId}
                className="flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs"
                style={{ background: id === lookId ? 'rgb(200 255 0 / 0.14)' : 'rgb(var(--ed-fg) / 0.05)',
                  border: `1px solid ${id === lookId ? 'rgb(200 255 0 / 0.6)' : 'rgb(var(--ed-fg) / 0.1)'}`, color: 'rgb(var(--ed-fg))' }}>
                <span style={{ display: 'inline-flex', flex: 'none' }}>
                  {[pal.bg, pal.accent, pal.text].map((c, i) => <span key={i} style={{ width: 10, height: 14, background: c || '#555', borderRadius: i === 0 ? '3px 0 0 3px' : i === 2 ? '0 3px 3px 0' : 0 }} />)}
                </span>
                <span className="truncate">{id === 'match' ? 'Match this video' : String(l?.name ?? id)}</span>
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
