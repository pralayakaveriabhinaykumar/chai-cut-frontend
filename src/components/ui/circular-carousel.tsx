'use client'

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'

// Styled with the landing page tokens (--card, --text, --muted, --accent, ...)
// so it follows the page theme.

export interface CarouselItem {
  id: string
  title: string
  description: string
  tag?: string
  icon?: React.ReactNode
}

export interface CircularCarouselProps {
  items: CarouselItem[]
  activeIndex?: number
  onActiveChange?: (index: number) => void
  autoPlay?: boolean
  autoPlayInterval?: number
  className?: string
  /** Optional picture for each card (landing Features: the feature's animated scene). With it the cards are sized by
   *  CSS (.cc-card-art / .cc-track-art in landing.css), the picture sits on top, and the big counter is left out. */
  renderArt?: (item: CarouselItem) => React.ReactNode
}

const VISIBLE_COUNT = 5
const MAX_RADIUS_X = 360
const RADIUS_Y = 100

// Below this track width the arc gets too cramped: show the active card with its
// neighbours peeking in from the screen edges instead
const COMPACT_WIDTH = 600

function getItemPosition(index: number, activeIndex: number, total: number, trackWidth: number, compactBelow = COMPACT_WIDTH) {
  const offset = index - activeIndex
  const half = Math.floor(VISIBLE_COUNT / 2)
  let adjustedOffset = offset

  if (offset > half) adjustedOffset = offset - total
  if (offset < -half) adjustedOffset = offset + total

  if (trackWidth < compactBelow) {
    const d = Math.abs(adjustedOffset)
    if (d > 1) return null
    return { x: adjustedOffset * trackWidth * 0.72, y: -30, scale: d ? 0.9 : 1, opacity: 1, dim: d ? 0.45 : 1, zIndex: 2 - d }
  }
  const radiusX = Math.min(MAX_RADIUS_X, trackWidth * 0.36)

  if (Math.abs(adjustedOffset) > half) return null   // only VISIBLE_COUNT cards on the arc

  const angle = (adjustedOffset / VISIBLE_COUNT) * Math.PI
  const x = Math.sin(angle) * radiusX
  const y = -Math.cos(angle) * RADIUS_Y

  const distance = Math.abs(adjustedOffset)
  const maxDistance = half + 1
  const scale = Math.max(0, 1 - (distance / maxDistance) * 0.28)
  // cards stay solid (no see-through overlaps); the ones further back are dimmed instead
  const dim = Math.max(0.3, 1 - (distance / maxDistance) * 0.85)
  const zIndex = VISIBLE_COUNT - distance

  return { x, y, scale, opacity: 1, dim, zIndex }
}

export function CircularCarousel({
  items,
  activeIndex: controlledIndex,
  onActiveChange,
  autoPlay = true,
  autoPlayInterval = 4000,
  className,
  renderArt,
}: CircularCarouselProps) {
  const reduceMotion = useReducedMotion()
  const [internalIndex, setInternalIndex] = useState(0)
  const [isFocused, setIsFocused] = useState(false)
  const [pageHidden, setPageHidden] = useState(false)
  const [onScreen, setOnScreen] = useState(true)
  const [trackWidth, setTrackWidth] = useState(1000)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const trackRef = useRef<HTMLDivElement | null>(null)

  const activeIndex = controlledIndex ?? internalIndex
  const total = items.length

  const goTo = useCallback(
    (index: number) => {
      const newIndex = ((index % total) + total) % total
      if (controlledIndex === undefined) setInternalIndex(newIndex)
      onActiveChange?.(newIndex)
    },
    [total, controlledIndex, onActiveChange],
  )

  const next = useCallback(() => goTo(activeIndex + 1), [activeIndex, goTo])
  const prev = useCallback(() => goTo(activeIndex - 1), [activeIndex, goTo])

  // Track width drives the arc size (and the compact phone layout)
  useEffect(() => {
    const el = trackRef.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => {
      setTrackWidth(entry.contentRect.width)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // No slide animations while scrolled out of view (saves work mid-scroll on phones)
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const io = new IntersectionObserver(([entry]) => setOnScreen(entry.isIntersecting))
    io.observe(el)
    return () => io.disconnect()
  }, [])

  // Don't queue up slides while the tab is in the background
  useEffect(() => {
    const onVisibility = () => setPageHidden(document.hidden)
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  // Loops forever at a steady pace (6 → 1 wraps via goTo). Each slide change —
  // automatic or clicked — restarts the countdown, so every slide gets the full
  // interval. Pauses only for keyboard focus, while scrolled out of view, and while
  // the tab is in the background.
  useEffect(() => {
    if (!autoPlay || reduceMotion || isFocused || pageHidden || !onScreen) return
    const id = setTimeout(next, autoPlayInterval)
    return () => clearTimeout(id)
  }, [autoPlay, autoPlayInterval, reduceMotion, isFocused, pageHidden, onScreen, activeIndex, next])

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') prev()
      if (e.key === 'ArrowRight') next()
    }
    const el = containerRef.current
    el?.addEventListener('keydown', handler)
    return () => el?.removeEventListener('keydown', handler)
  }, [next, prev])

  const activeItem = items[activeIndex]
  const navBtn =
    'flex h-10 w-10 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--hover)] text-[var(--muted)] transition-colors hover:text-[var(--text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]'

  return (
    <div
      ref={containerRef}
      tabIndex={0}
      role="region"
      aria-label="Features"
      aria-roledescription="carousel"
      onFocus={e => setIsFocused(e.target.matches(':focus-visible'))}
      onBlur={() => setIsFocused(false)}
      className={cn('relative flex flex-col items-center justify-center gap-6 outline-none', className)}
    >
      {/* Circular track */}
      <div ref={trackRef} className={cn('relative w-full max-w-5xl', renderArt ? 'cc-track-art' : 'h-[310px] sm:h-[380px]')}>
        {items.map((item, i) => {
          // (with pictures the cards are wider: the arc only from a 900px track — tablets get the front card with its
          // neighbours peeking in from the edges, like phones)
          const compactBelow = renderArt ? 900 : COMPACT_WIDTH
          const pos = getItemPosition(i, activeIndex, total, trackWidth, compactBelow)
            ?? { x: 0, y: trackWidth < compactBelow ? -30 : 0, scale: 0.6, opacity: 0, dim: 0.3, zIndex: 0 }
          const isActive = i === activeIndex
          const hidden = pos.opacity === 0

          return (
            <motion.button
              key={item.id}
              type="button"
              initial={false}
              animate={{ x: pos.x, y: pos.y, scale: pos.scale, opacity: pos.opacity, filter: `brightness(${pos.dim})` }}
              transition={{ duration: reduceMotion ? 0 : 0.65, ease: [0.22, 1, 0.36, 1] }}
              onClick={() => goTo(i)}
              aria-label={item.title}
              aria-current={isActive}
              aria-hidden={hidden || undefined}
              tabIndex={hidden ? -1 : undefined}
              style={{ zIndex: pos.zIndex, pointerEvents: hidden ? 'none' : undefined }}
              className={cn(
                'absolute left-1/2 top-1/2 flex cursor-pointer flex-col items-start overflow-hidden rounded-2xl border text-left transition-[box-shadow,border-color] duration-300',
                renderArt ? 'cc-card-art' : '-ml-[144px] -mt-[106px] h-[212px] w-[288px] gap-4 p-5',
                'bg-[linear-gradient(180deg,var(--card-hover),var(--card))] shadow-[inset_0_1px_0_var(--border)]',
                isActive
                  ? 'border-[var(--border-strong)] shadow-[0_24px_60px_-12px_rgba(0,0,0,0.6)]'
                  : 'border-[var(--border)] shadow-[0_8px_24px_-4px_rgba(0,0,0,0.35)]',
              )}
            >
              {renderArt && <div className="cc-art fg fs-art fa-host" aria-hidden="true">{renderArt(item)}</div>}
              <div className={cn('flex w-full items-center justify-between', renderArt && 'cc-meta')}>
                {item.tag && (
                  <span className="rounded-full bg-[var(--hover)] px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.1em] text-[var(--muted)]">
                    {item.tag}
                  </span>
                )}
                {!renderArt && item.icon}
              </div>
              <div className={cn('w-full', renderArt && 'cc-text')}>
                <h3
                  className={cn(
                    'font-bold leading-tight tracking-[-0.02em] transition-colors duration-300',
                    'line-clamp-2',
                    isActive ? 'text-[17px] text-[var(--text)]' : 'text-[15px] text-[var(--muted)]',
                  )}
                >
                  {item.title}
                </h3>
                <p
                  className={cn(
                    'mt-2 line-clamp-3 text-[13px] leading-[1.55] transition-opacity duration-300',
                    // side cards show only their title, so they don't compete with the one in front
                    isActive ? 'text-[var(--muted)] opacity-100' : 'text-[var(--dim)] opacity-0',
                  )}
                >
                  {item.description}
                </p>
              </div>
            </motion.button>
          )
        })}

        {/* Center counter (not with pictures: the dots show the place) */}
        {!renderArt && <motion.div
          key={activeItem.id}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: 'easeOut' }}
          className="pointer-events-none absolute inset-x-0 bottom-2 flex flex-col items-center"
          aria-live="polite"
        >
          <span className="text-5xl font-black tracking-tight text-[var(--text)] opacity-90">
            {String(activeIndex + 1).padStart(2, '0')}
          </span>
          <span className="mt-1 text-xs text-[var(--dim)]">of {String(total).padStart(2, '0')}</span>
        </motion.div>}
      </div>

      {/* Controls */}
      <div className="flex items-center gap-4">
        <motion.button type="button" whileHover={{ scale: 1.08 }} whileTap={{ scale: 0.95 }} onClick={prev} aria-label="Previous feature" className={navBtn}>
          <ChevronLeft className="size-5" />
        </motion.button>

        <div className="flex items-center gap-1.5">
          {items.map((item, i) => (
            <button
              key={item.id}
              type="button"
              aria-current={i === activeIndex}
              onClick={() => goTo(i)}
              aria-label={`Go to ${item.title}`}
              className={cn(
                'h-1.5 rounded-full transition-all duration-300',
                i === activeIndex ? 'w-6 bg-[var(--accent)]' : 'w-1.5 bg-[var(--border-strong)] hover:bg-[var(--muted)]',
              )}
            />
          ))}
        </div>

        <motion.button type="button" whileHover={{ scale: 1.08 }} whileTap={{ scale: 0.95 }} onClick={next} aria-label="Next feature" className={navBtn}>
          <ChevronRight className="size-5" />
        </motion.button>
      </div>
    </div>
  )
}

export default CircularCarousel
