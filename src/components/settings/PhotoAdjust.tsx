'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

/**
 * Adjust a new profile photo before it's saved (user, 2026-12-01: "the profile photo should be adjustable"): the picked
 * picture in a square with the circle the profile shows; drag to move it, zoom with the slider, the mouse wheel or + / −,
 * arrow keys to nudge. The picture always covers the circle (no empty edge). Save cuts exactly what's in the square to
 * `size` px (JPEG). Styles: .pa-* in globals.css.
 */
const VIEW = 288          // the square on screen (px)
const MAX_ZOOM = 4

export function PhotoAdjust({ file, size, onCancel, onSave }: {
  file: File
  size: number
  onCancel: () => void
  onSave: (photo: Blob) => Promise<void> | void
}) {
  const [img, setImg] = useState<HTMLImageElement | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [zoom, setZoom] = useState(1)
  const [pos, setPos] = useState({ x: 0, y: 0 })   // the picture's top-left in the square (px)
  const [saving, setSaving] = useState(false)
  const drag = useRef<{ id: number; x: number; y: number; px: number; py: number } | null>(null)
  const stage = useRef<HTMLDivElement>(null)
  const saveBtn = useRef<HTMLButtonElement>(null)

  // the picture, opened from the file
  useEffect(() => {
    // (live: a picture still loading when this ends — React runs it twice in development — mustn't report anything)
    let live = true
    const url = URL.createObjectURL(file)
    const im = new Image()
    im.onload = () => {
      if (!live) return
      if (!im.naturalWidth || !im.naturalHeight) { setError('That file could not be opened as a picture'); return }
      setError(null); setImg(im)
    }
    im.onerror = () => { if (live) setError('That file could not be opened as a picture') }
    im.src = url
    return () => { live = false; URL.revokeObjectURL(url) }
  }, [file])

  // how big the picture is drawn: at zoom 1 its shorter side just fills the square
  const scaleAt = useCallback((z: number) => (img ? (VIEW / Math.min(img.naturalWidth, img.naturalHeight)) * z : 1), [img])
  // keep the square covered: the picture's edges never come inside it
  const clampPos = useCallback((x: number, y: number, z: number) => {
    if (!img) return { x, y }
    const s = scaleAt(z), w = img.naturalWidth * s, h = img.naturalHeight * s
    return { x: Math.min(0, Math.max(VIEW - w, x)), y: Math.min(0, Math.max(VIEW - h, y)) }
  }, [img, scaleAt])

  const centre = useCallback(() => {
    if (!img) return
    const s = scaleAt(1)
    setZoom(1)
    setPos({ x: (VIEW - img.naturalWidth * s) / 2, y: (VIEW - img.naturalHeight * s) / 2 })
  }, [img, scaleAt])
  useEffect(() => { centre() }, [centre])
  useEffect(() => { if (img) saveBtn.current?.focus() }, [img])

  // zoom to z, keeping the point (fx, fy) of the square where it is (the middle for the slider / keys)
  // (the latest zoom and position, for the wheel and keys between renders)
  const now = useRef({ zoom: 1, pos: { x: 0, y: 0 } })
  now.current = { zoom, pos }
  const zoomTo = useCallback((z: number, fx = VIEW / 2, fy = VIEW / 2) => {
    const nz = Math.min(MAX_ZOOM, Math.max(1, z))
    const { zoom: oz, pos: p } = now.current
    const k = scaleAt(nz) / scaleAt(oz)
    const np = clampPos(fx - (fx - p.x) * k, fy - (fy - p.y) * k, nz)
    now.current = { zoom: nz, pos: np }
    setZoom(nz); setPos(np)
  }, [scaleAt, clampPos])

  // the mouse wheel zooms at the pointer (a passive listener can't stop the page scrolling: added by hand)
  useEffect(() => {
    const el = stage.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      zoomTo(now.current.zoom * Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoomTo, img])

  const down = (e: React.PointerEvent) => {
    if (!img) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, px: pos.x, py: pos.y }
  }
  const move = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    setPos(clampPos(d.px + e.clientX - d.x, d.py + e.clientY - d.y, zoom))
  }
  const up = (e: React.PointerEvent) => { if (drag.current?.id === e.pointerId) drag.current = null }

  async function save() {
    if (!img || saving) return
    setSaving(true); setError(null)
    try {
      const s = scaleAt(zoom)
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = size
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('Your browser could not prepare the photo')
      ctx.imageSmoothingQuality = 'high'
      // exactly what's in the square: from the picture's own pixels
      ctx.drawImage(img, -pos.x / s, -pos.y / s, VIEW / s, VIEW / s, 0, 0, size, size)
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9))
      if (!blob) throw new Error('Your browser could not prepare the photo')
      await onSave(blob)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your photo')
      setSaving(false)
    }
  }

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); if (!saving) onCancel(); return }
    if ((e.target as HTMLElement).tagName === 'INPUT') return   // (the slider has its own keys)
    const step = e.shiftKey ? 30 : 8
    const nudge: Record<string, [number, number]> = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }
    if (nudge[e.key] && (e.target as HTMLElement) === stage.current) {
      e.preventDefault(); const [dx, dy] = nudge[e.key]; setPos(p => clampPos(p.x + dx, p.y + dy, zoom))
    } else if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomTo(zoom * 1.15) }
    else if (e.key === '-' || e.key === '_') { e.preventDefault(); zoomTo(zoom / 1.15) }
  }

  const s = scaleAt(zoom)
  const node = (
    <div className="pa-backdrop" onPointerDown={e => { if (e.target === e.currentTarget && !saving) onCancel() }}>
      <div className="pa-dialog" role="dialog" aria-modal="true" aria-labelledby="pa-title" onKeyDown={onKey}>
        <h2 id="pa-title" className="pa-title">Adjust your photo</h2>
        <p className="pa-sub">Drag to move it, zoom to fit. The circle is what people see.</p>

        <div
          ref={stage} className="pa-stage" tabIndex={0} aria-label="Photo position: drag, or use the arrow keys"
          style={{ width: VIEW, height: VIEW }} data-dragging={drag.current ? '' : undefined}
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
        >
          {img && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={img.src} alt="" draggable={false} className="pa-img"
              style={{ width: img.naturalWidth * s, height: img.naturalHeight * s, transform: `translate(${pos.x}px, ${pos.y}px)` }} />
          )}
          {!img && !error && <span className="pa-loading">Opening…</span>}
          <span className="pa-ring" aria-hidden="true" />
        </div>

        <div className="pa-zoom">
          <button type="button" className="pa-zbtn" onClick={() => zoomTo(zoom / 1.15)} disabled={!img || zoom <= 1} aria-label="Zoom out">−</button>
          <input type="range" min={1} max={MAX_ZOOM} step={0.01} value={zoom} disabled={!img}
            onChange={e => zoomTo(Number(e.target.value))} aria-label="Zoom" className="pa-range"
            style={{ '--pa-fill': `${((zoom - 1) / (MAX_ZOOM - 1)) * 100}%` } as React.CSSProperties} />
          <button type="button" className="pa-zbtn" onClick={() => zoomTo(zoom * 1.15)} disabled={!img || zoom >= MAX_ZOOM} aria-label="Zoom in">+</button>
        </div>

        {error && <p className="pa-error" role="alert">{error}</p>}

        <div className="pa-actions">
          <button type="button" className="st-btn st-btn-ghost" onClick={centre} disabled={!img || saving}>Reset</button>
          <span className="pa-gap" />
          <button type="button" className="st-btn st-btn-ghost" onClick={onCancel} disabled={saving}>Cancel</button>
          <button ref={saveBtn} type="button" className="st-btn st-btn-lime" onClick={save} disabled={!img || saving}>{saving ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
    </div>
  )
  return typeof document === 'undefined' ? null : createPortal(node, document.body)
}
