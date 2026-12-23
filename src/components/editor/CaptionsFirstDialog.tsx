'use client'

import { useEffect, useRef } from 'react'

/**
 * (22 Dec, user) Make hook on a clip with no captions: a small card in the Hook panel itself, in the Make hook
 * button's place (no pop-up over the screen, no extra detail): the title with "Not now" beside it, one plain line,
 * the main button at the bottom with the total. The main button has the focus (Enter); Esc or Not now closes it.
 *   go    → "Get captions + make hook"
 *   short → too few credits for both: "Buy a top-up"
 *   free  → the Free plan has no captions: "See plans"
 * Styles: .cfh-* in app/globals.css.
 */
import type { CaptionsCard } from '@/lib/shared/hookCaptions'
export type CaptionsFirstAsk = CaptionsCard

export function CaptionsFirstDialog({ ask, onGo, onClose }: { ask: CaptionsFirstAsk; onGo: () => void; onClose: () => void }) {
  const goRef = useRef<HTMLButtonElement>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    goRef.current?.focus()
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); closeRef.current() } }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  const act = () => {
    onClose()
    if (ask.kind === 'go') onGo()
    else window.location.href = '/pricing'
  }

  const line = ask.kind === 'free'
    ? 'A hook needs captions. Captions are on Starter and above.'
    : ask.kind === 'short'
      ? `A hook needs captions. You need ${ask.short} more credit${ask.short === 1 ? '' : 's'}.`
      : 'A hook needs captions. You only get them once for this clip.'
  const label = ask.kind === 'free' ? 'See plans' : ask.kind === 'short' ? 'Buy a top-up' : 'Get captions + make hook'

  return (
    <div role="group" aria-labelledby="cfh-title" aria-describedby="cfh-body" className="cfh-card">
      <div className="cfh-head">
        <span className="cfh-ic" aria-hidden="true">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="5" width="18" height="14" rx="3" /><path d="M10 10.5a2 2 0 1 0 0 3M16.5 10.5a2 2 0 1 0 0 3" />
          </svg>
        </span>
        <p id="cfh-title" className="cfh-title">Captions needed first</p>
        <button type="button" className="cfh-later" onClick={onClose}>Not now</button>
      </div>
      <p id="cfh-body" className="cfh-body">{line}</p>
      <button ref={goRef} type="button" className="cfh-go" onClick={act}>
        <span className="cfh-go-label">{label}</span>
        {ask.kind === 'go' && ask.total !== null && <><span className="cfh-sep" aria-hidden="true" /><span className="cfh-price">{ask.total} credits</span></>}
        <span className="cfh-shine" aria-hidden="true" />
      </button>
    </div>
  )
}
