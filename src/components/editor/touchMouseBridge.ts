'use client'

import { useCallback, useRef } from 'react'

/**
 * Touch screens (user 2026-12-29: the editor on phones). Most drags on the video — moving and resizing a text, the
 * captions, a graphic, a B-roll box — are written for a mouse (onMouseDown + window mousemove/mouseup). A finger
 * sends touch events instead, so they didn't move. Inside the area this is attached to, one finger's touch is
 * passed on as the mouse events those handlers wait for: mousedown → mousemove → mouseup, then click (a tap) and
 * dblclick (two quick taps). Buttons, links, text boxes and the format bar keep their own native taps; the framing
 * box and the timeline already use pointer events and aren't affected. Mouse screens: nothing is attached.
 */
const NATIVE = 'input, textarea, select, [contenteditable="true"], button, a, .ed-canvas-bar, [data-touch-native]'

function attach(root: HTMLElement): () => void {
  let start: { x: number; y: number; t: number; target: HTMLElement } | null = null
  let moved = false
  let lastTap = { t: 0, x: 0, y: 0 }
  const fire = (type: string, t: Touch, target: HTMLElement) => target.dispatchEvent(new MouseEvent(type, {
    bubbles: true, cancelable: true, view: window, clientX: t.clientX, clientY: t.clientY, screenX: t.screenX, screenY: t.screenY,
    button: 0, buttons: type === 'mousedown' || type === 'mousemove' ? 1 : 0, detail: type === 'dblclick' ? 2 : 1,
  }))
  const onStart = (e: TouchEvent) => {
    if (e.touches.length !== 1) { start = null; return }
    const target = e.target as HTMLElement
    if (!(target instanceof Element) || target.closest(NATIVE)) return
    const t = e.touches[0]
    start = { x: t.clientX, y: t.clientY, t: Date.now(), target }
    moved = false
    e.preventDefault()   // no page scroll or zoom under the finger, and no second (emulated) mouse press after it
    fire('mousedown', t, target)
  }
  const onMove = (e: TouchEvent) => {
    if (!start) return
    const t = e.touches[0]
    if (!t) return
    if (Math.abs(t.clientX - start.x) > 4 || Math.abs(t.clientY - start.y) > 4) moved = true
    e.preventDefault()
    fire('mousemove', t, start.target)
  }
  const onEnd = (e: TouchEvent) => {
    if (!start) return
    const t = e.changedTouches[0]
    const s = start
    start = null
    if (!t) return
    fire('mouseup', t, s.target)
    if (!moved && Date.now() - s.t < 500) {
      fire('click', t, s.target)
      const now = Date.now()
      if (now - lastTap.t < 320 && Math.abs(t.clientX - lastTap.x) < 24 && Math.abs(t.clientY - lastTap.y) < 24) {
        fire('dblclick', t, s.target); lastTap = { t: 0, x: 0, y: 0 }
      } else lastTap = { t: now, x: t.clientX, y: t.clientY }
    }
  }
  root.addEventListener('touchstart', onStart, { passive: false })
  root.addEventListener('touchmove', onMove, { passive: false })
  root.addEventListener('touchend', onEnd)
  root.addEventListener('touchcancel', onEnd)
  return () => {
    root.removeEventListener('touchstart', onStart)
    root.removeEventListener('touchmove', onMove)
    root.removeEventListener('touchend', onEnd)
    root.removeEventListener('touchcancel', onEnd)
  }
}

/** A callback ref: put it on an area whose mouse-only drags should also follow a finger */
export function useTouchMouseBridge() {
  const off = useRef<(() => void) | null>(null)
  return useCallback((el: HTMLElement | null) => {
    off.current?.(); off.current = null
    if (el && typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches) off.current = attach(el)
  }, [])
}
