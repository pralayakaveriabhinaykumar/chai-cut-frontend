'use client'

import { useEffect, useRef } from 'react'
import Link from 'next/link'
import type { Tone } from '@/lib/notices'
import { ConfirmDialog } from '@/components/editor/ConfirmDialog'
import { defaultMs, dismissToast, useNotices, type Toast } from './store'
import './notices.css'

/** A tone's mark (or the padlock / copy sign): tick, i, triangle, ! */
export function NoticeIcon({ tone, icon, size = 14 }: { tone: Tone; icon?: 'lock' | 'copy'; size?: number }) {
  const p = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2.3, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true }
  if (icon === 'lock') return <svg {...p}><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 018 0v4" /></svg>
  if (icon === 'copy') return <svg {...p}><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15H4.5A1.5 1.5 0 0 1 3 13.5v-9A1.5 1.5 0 0 1 4.5 3h9A1.5 1.5 0 0 1 15 4.5V5" /></svg>
  if (tone === 'ok') return <svg {...p}><path d="M5 12.5l4.2 4.2L19 7" /></svg>
  if (tone === 'warn') return <svg {...p}><path d="M12 9v4M12 17h.01" /><path d="M10.3 3.9L2.4 17.6A2 2 0 004.1 20.6h15.8a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z" /></svg>
  if (tone === 'error') return <svg {...p}><circle cx="12" cy="12" r="9" /><path d="M12 7.5v5.5M12 16.5h.01" /></svg>
  return <svg {...p}><circle cx="12" cy="12" r="9" /><path d="M12 16v-4.5M12 8h.01" /></svg>
}

/**
 * The toast's own symbol (user, 2026-12-02: "unique… the red minimal, not the whole symbol"): drawn in soft grey,
 * with one small part in the tone's colour — the error's dot, the warning's dot, the tick's short stroke — that
 * lights up once as the toast comes in (.nt-ico-hi in notices.css)
 */
function ToastIcon({ tone, icon }: { tone: Tone; icon?: 'lock' | 'copy' }) {
  const p = { width: 15, height: 15, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true }
  if (icon) return <NoticeIcon tone={tone} icon={icon} size={14} />
  if (tone === 'error') return (
    <svg {...p}>
      <path d="M12 2.8l7.9 4.6v9.2L12 21.2l-7.9-4.6V7.4z" opacity=".55" />
      <path d="M12 7.6v5.2" />
      <circle className="nt-ico-hi" cx="12" cy="16.4" r="1.55" fill="currentColor" stroke="none" />
    </svg>
  )
  if (tone === 'warn') return (
    <svg {...p}>
      <path d="M10.3 3.9L2.4 17.6A2 2 0 004.1 20.6h15.8a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z" opacity=".55" />
      <path d="M12 8.8v4.2" />
      <circle className="nt-ico-hi" cx="12" cy="16.6" r="1.4" fill="currentColor" stroke="none" />
    </svg>
  )
  if (tone === 'ok') return (
    <svg {...p}>
      <circle cx="12" cy="12" r="9" opacity=".55" />
      <path className="nt-ico-hi" d="M8 12.4l2.7 2.7" />
      <path d="M10.7 15.1L16.2 9.2" />
    </svg>
  )
  return (
    <svg {...p}>
      <circle cx="12" cy="12" r="9" opacity=".55" />
      <path d="M12 11.2v5" />
      <circle cx="12" cy="7.9" r="1.3" fill="currentColor" stroke="none" />
    </svg>
  )
}

/**
 * The alert card's symbol on a wide screen (user, 2026-12-02: "the symbol related to that alert"): what it's about,
 * drawn in soft grey, and one small part in the tone's colour (.nt-ico-hi: the dot, lit once as the card comes in)
 */
export type AlertSymbol = 'spark' | 'coin' | 'upload' | 'trash' | 'export' | 'card' | 'user' | 'photo' | 'scissors' | 'receipt'
function AlertGlyph({ symbol }: { symbol: AlertSymbol }) {
  const g = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, opacity: 0.6 }
  const dot = (cx: number, cy: number, r = 2.2) => <circle className="nt-ico-hi" cx={cx} cy={cy} r={r} fill="currentColor" />
  const shapes: Record<AlertSymbol, React.ReactNode> = {
    // Make my clips: its spark, and the dot it missed
    spark: <><path {...g} d="M11 3l1.8 5.4L18 10l-5.2 1.7L11 17l-1.8-5.3L4 10l5.2-1.6z" />{dot(18.5, 18.5, 2.4)}</>,
    // credits: a stack of coins
    coin: <><g {...g}><ellipse cx="10" cy="6.5" rx="6" ry="2.5" /><path d="M4 6.5v5c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5v-5" /><path d="M4 11.5v5c0 1.4 2.7 2.5 6 2.5 1.2 0 2.3-.15 3.2-.4" /></g>{dot(18.5, 17.5)}</>,
    // an upload: the tray and its arrow, stopped at the top
    upload: <><g {...g}><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" /><path d="M12 15V7M8 10.5L12 6.5l4 4" /></g>{dot(12, 3.2, 1.9)}</>,
    // a delete: the bin
    trash: <><g {...g}><path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 12.5a1.5 1.5 0 0 0 1.5 1.5h6a1.5 1.5 0 0 0 1.5-1.5L17.5 7" /></g>{dot(12, 14, 1.9)}</>,
    // an export: the clip's frame, the arrow out of it, stopped
    export: <><g {...g}><path d="M18 13.5V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4.5" /><path d="M11 13l7-7M13.5 5.5H18.5v5" /></g>{dot(19.5, 19.5, 1.9)}</>,
    // a payment: the card, its chip the dot
    card: <><g {...g}><rect x="3" y="5.5" width="18" height="13" rx="2.5" /><path d="M3 10h18" /></g>{dot(16.5, 14.5, 1.8)}</>,
    // the account: a person
    user: <><g {...g}><circle cx="11" cy="8" r="3.5" /><path d="M4.5 20c.8-3.6 3.4-5.5 6.5-5.5 1.6 0 3 .5 4.2 1.4" /></g>{dot(18.5, 18.5)}</>,
    // a photo: the picture, its sun the dot
    photo: <><g {...g}><rect x="3" y="4.5" width="18" height="15" rx="3" /><path d="M3.5 17l5-5 4 4 2.5-2.5 5.5 5" /></g>{dot(15.8, 9.3, 1.9)}</>,
    // a clip: the scissors, the cut missed
    scissors: <><g {...g}><circle cx="6" cy="6" r="2.6" /><circle cx="6" cy="18" r="2.6" /><path d="M8.2 7.5L14 12M8.2 16.5L20 6" /></g>{dot(18, 17)}</>,
    // billing: a receipt
    receipt: <><g {...g}><path d="M6 3h12v18l-2-1.4-2 1.4-2-1.4-2 1.4-2-1.4L6 21z" /><path d="M9.5 8h5M9.5 12h5" /></g>{dot(12, 16, 1.7)}</>,
  }
  return <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">{shapes[symbol]}</svg>
}

function CloseIcon() {
  return <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
}

// ── Toasts ───────────────────────────────────────────────────────────────────

function ToastItem({ t }: { t: Toast }) {
  // Its own timer: paused while pointed at or focused (user can read it), started over when shown again
  const ms = t.live ? null : t.ms === undefined ? defaultMs(t.tone) : t.ms
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const left = useRef(ms ?? 0)
  const since = useRef(0)
  const run = () => {
    if (ms == null) return
    since.current = Date.now()
    timer.current = setTimeout(() => dismissToast(t.id), left.current)
  }
  const hold = () => {
    if (!timer.current) return
    clearTimeout(timer.current); timer.current = null
    left.current = Math.max(1200, left.current - (Date.now() - since.current))
  }
  useEffect(() => {
    left.current = ms ?? 0
    run()
    return () => { if (timer.current) clearTimeout(timer.current); timer.current = null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t.n, ms])
  const a = t.action
  return (
    <div className="nt nt-toast" data-tone={t.tone} data-live={t.live ? '' : undefined}
      role={t.tone === 'error' ? 'alert' : 'status'}
      onPointerEnter={hold} onPointerLeave={run} onFocus={hold} onBlur={run}>
      <span className="nt-ico"><ToastIcon tone={t.tone} icon={t.icon} /></span>
      <span className="nt-toast-text">{t.text}</span>
      {a && (a.href
        // (a file from the server — a download — is a plain link; a page of the site goes through the router)
        ? a.href.startsWith('/api/')
          ? <a href={a.href} download className="nt-act" onClick={() => { a.onClick?.(); dismissToast(t.id) }}>{a.label}</a>
          : <Link href={a.href} className="nt-act" onClick={() => { a.onClick?.(); dismissToast(t.id) }}>{a.label}</Link>
        : <button type="button" className="nt-act" onClick={() => { dismissToast(t.id); a.onClick?.() }}>{a.label}</button>)}
      {!t.live && (
        <button type="button" className="nt-x" aria-label="Close this message" onClick={() => dismissToast(t.id)}><CloseIcon /></button>
      )}
    </div>
  )
}

/** The stack of toasts, bottom centre of every page (in Providers) */
export function Toaster() {
  const toasts = useNotices(s => s.toasts)
  if (!toasts.length) return null
  return (
    <div className="nt-toasts" aria-live="polite">
      {toasts.map(t => <ToastItem key={t.id} t={t} />)}
    </div>
  )
}

// ── Alert card ───────────────────────────────────────────────────────────────

/**
 * Something the user pressed failed (or, amber, needs a look): what failed, why and what to do, Try again and
 * ×. `float`: the editor's, top right under Export; otherwise in its place in the page.
 */
export function AlertCard({ tone = 'error', title, detail, children, onRetry, retryLabel = 'Try again', retryDisabled, onClose, float, symbol, className, style }: {
  tone?: 'error' | 'warn' | 'info' | 'ok'
  title: React.ReactNode
  detail?: React.ReactNode
  /** Beside the detail (a Buy credits link) */
  children?: React.ReactNode
  onRetry?: () => void
  retryLabel?: string
  retryDisabled?: boolean
  onClose?: () => void
  float?: boolean
  /** What it's about (a wide screen's symbol, AlertGlyph); none: the bottom alerts' symbol for its tone */
  symbol?: AlertSymbol
  className?: string
  style?: React.CSSProperties
}) {
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={`nt nt-card${className ? ` ${className}` : ''}`} data-tone={tone} data-float={float ? '' : undefined} style={style}>
      {/* (two symbols: the phone's, as it was, and the wide screen's; notices.css shows the one for the screen) */}
      <span className="nt-ico nt-ico-was"><NoticeIcon tone={tone} /></span>
      <span className="nt-ico nt-ico-now">{symbol ? <AlertGlyph symbol={symbol} /> : <ToastIcon tone={tone} />}</span>
      <span className="flex-1 min-w-0">
        <span className="nt-card-title">{title}</span>
        {(detail || children) && <span className="nt-card-text">{detail}{children}</span>}
        {onRetry && (
          <span className="nt-card-acts">
            <button type="button" className="nt-btn" onClick={onRetry} disabled={retryDisabled}>{retryLabel}</button>
          </span>
        )}
      </span>
      {onClose && <button type="button" className="nt-x" aria-label="Dismiss this message" onClick={onClose}><CloseIcon /></button>}
    </div>
  )
}

// ── Field message ────────────────────────────────────────────────────────────

/** What to fix in the box above it: a wrong link, passwords that don't match */
export function FieldMessage({ children, className, id }: { children: React.ReactNode; className?: string; id?: string }) {
  return (
    <p role="alert" id={id} className={`nt nt-field${className ? ` ${className}` : ''}`}>
      <span className="nt-ico"><NoticeIcon tone="error" size={13} /></span>
      <span>{children}</span>
    </p>
  )
}

// ── Confirm, from anywhere ───────────────────────────────────────────────────

/** Shows askConfirm's question (in Providers) */
export function ConfirmHost() {
  const pending = useNotices(s => s.confirm)
  if (!pending) return null
  const { resolve, ...options } = pending
  const close = () => useNotices.setState(s => (s.confirm === pending ? { confirm: null } : s))
  return (
    <ConfirmDialog {...options}
      onConfirm={checked => resolve(true, checked)}
      onCancel={() => resolve(false, false)}
      // (the dialog closes before it says which button: an answer given right after wins, a promise
      // takes only its first; Esc or a click outside gives none, so it ends as false)
      onClose={() => { close(); queueMicrotask(() => resolve(false, false)) }} />
  )
}
