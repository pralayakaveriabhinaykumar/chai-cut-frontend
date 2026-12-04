'use client'

import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  AGENCY_FEATURES, AGENCY_REPLY_WITHIN, AGENCY_SIGNIN_HREF, CLIENT_COUNTS, EMPTY_AGENCY_REQUEST, START_WHEN, TEAM_SIZES, VIDEO_HOURS, type AgencyRequestInput,
} from '@/lib/agencyRequest'
import { PlanSymbol } from '@/components/ui/account-menu'

/**
 * The Agency column on the pricing page (user, 2026-12-02): Agency is asked for, not bought. "Custom" in place of a
 * price, what it is for, and Request Agency access — signed out, sign in first (back here with the form open:
 * ?agency=1); a request already sent shows its day instead. The form: who they are and what they need; sent to
 * /api/agency-request (saved, emailed to support@, a confirmation to them). Styles: .st-* (globals.css), .ag-*.
 */

type Sent = { status: string; createdAt: string }
const day = (d: string) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })

export function AgencyCard({ signedIn, current = false }: { signedIn: boolean; current?: boolean }) {
  const [sent, setSent] = useState<Sent | null>(null)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!signedIn || current) return
    fetch('/api/agency-request', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).then(d => d && setSent(d.request)).catch(() => {})
  }, [signedIn, current])
  // Back from signing in (?agency=1): the form opens by itself, unless one is already sent
  useEffect(() => {
    if (!signedIn || current) return
    const p = new URLSearchParams(window.location.search)
    if (p.get('agency') !== '1') return
    p.delete('agency')
    window.history.replaceState(null, '', `${window.location.pathname}${p.size ? `?${p}` : ''}${window.location.hash}`)
    setOpen(true)
  }, [signedIn, current])

  return (
    <div id="agency" className="st-pack st-plan ag-card">
      <span className="pc-edge" aria-hidden="true" />
      {/* the top on a wide screen (user, 2026-12-02): the home page's Agency card — the crown, the name and a grey tag in
          one row, "Custom" big, "Set up with you", the bold line and the short lead (components/ui/pricing.tsx).
          The phone keeps the centred top below (.ag-old). An account on Agency: still "Custom" (never the amount), its
          tag "Your plan", no request. */}
      <div className="ag-head">
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-2.5 text-xl font-bold tracking-[-0.02em] text-[var(--text)]">
            <span className="price-sym" aria-hidden="true"><PlanSymbol tier="agency" size={15} className="price-sym-svg" /></span>
            Agency
          </h3>
          <span className="whitespace-nowrap rounded-full px-2.5 py-[5px] text-[10px] font-bold uppercase leading-none tracking-[0.07em] bg-[var(--hover)] text-[var(--muted)]">
            {current ? 'Your plan' : 'For teams'}
          </span>
        </div>
        <div className="mt-4 flex items-baseline gap-1.5">
          <span className="text-4xl font-extrabold tracking-[-0.045em] text-[var(--text)]">Custom</span>
        </div>
        <p className="mt-1.5 text-sm text-[var(--muted)]">Set up with you</p>
        <div className="mt-5">
          <p className="text-[15.5px] font-bold leading-snug text-[var(--text)]">Made for many clients.</p>
          <p className="mt-1 text-sm text-[var(--muted)]">Tell us what you need and we build a plan for you.</p>
        </div>
      </div>
      <span className="st-pack-badge ag-badge ag-old">{current ? 'Your plan' : 'For teams'}</span>
      <span className="st-plan-name ag-old">Agency</span>
      <span className="st-pack-price ag-old">Custom</span>
      <span className="st-pack-credits ag-old">Made for many clients</span>
      <p className="ag-lead ag-old">For agencies and teams making clips for several brands. Tell us what you need and we set up a plan for you.</p>
      <dl className="st-plan-rows">
        {AGENCY_FEATURES.map(([k, v]) => <div key={k} className="is-strong"><dt>{k}</dt><dd>{v}</dd></div>)}
      </dl>
      {/* The card's foot (user, 2026-12-03): on a wide screen at the card's bottom, level with the other plans' buttons
          (.ag-foot); the button with its crown and arrow, lit on hover (.ag-go). The phone keeps it as it was. */}
      <div className="ag-foot">
      {current ? (
        <span className="st-plan-state">You&apos;re on Agency</span>
      ) : sent ? (
        <>
          <span className="st-plan-state">Request sent on {day(sent.createdAt)}</span>
          <p className="ag-note">We&apos;ll get in touch {AGENCY_REPLY_WITHIN}.</p>
        </>
      ) : signedIn ? (
        <button type="button" className="st-btn st-btn-ghost st-pack-buy ag-go" onClick={() => setOpen(true)}><AgencyGoLabel /></button>
      ) : (
        <>
          <a className="st-btn st-btn-ghost st-pack-buy ag-signin ag-go" href={AGENCY_SIGNIN_HREF}><AgencyGoLabel /></a>
          <p className="ag-note">You&apos;ll sign in first.</p>
        </>
      )}
      </div>
      {open && <AgencyForm onClose={() => setOpen(false)} onSent={s => setSent(s)} />}
    </div>
  )
}

/** The request button's words, with the crown before them and an arrow after (both shown on a wide screen only) */
function AgencyGoLabel() {
  return (
    <>
      <span className="ag-go-crown" aria-hidden="true"><PlanSymbol tier="agency" size={14} className="ag-go-crown-svg" /></span>
      <span className="ag-go-text">Request Agency access</span>
      <span className="ag-go-arrow" aria-hidden="true">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
      </span>
    </>
  )
}

type Errors = Partial<Record<keyof AgencyRequestInput, string>>

function AgencyForm({ onClose, onSent }: { onClose: () => void; onSent: (s: Sent) => void }) {
  const [v, setV] = useState<AgencyRequestInput>(EMPTY_AGENCY_REQUEST)
  const [fax, setFax] = useState('')
  const [errors, setErrors] = useState<Errors>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const close = useCallback(() => { if (!busy) onClose() }, [busy, onClose])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); close() } }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [close])

  const set = <K extends keyof AgencyRequestInput>(k: K) => (e: { target: { value: string; checked?: boolean; type?: string } }) => {
    const val = (e.target.type === 'checkbox' ? !!e.target.checked : e.target.value) as AgencyRequestInput[K]
    setV(x => ({ ...x, [k]: val }))
    if (errors[k]) setErrors(x => ({ ...x, [k]: undefined }))
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true); setError(null)
    try {
      const res = await fetch('/api/agency-request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...v, fax }) })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) {
        if (d.fields) setErrors(d.fields)
        setError(d.error ?? 'It didn’t go through. Please try again.')
        // (one already sent: show it on the card)
        if (res.status === 409) onSent({ status: 'new', createdAt: new Date().toISOString() })
        return
      }
      setDone(true)
      onSent(d.request)
    } catch {
      setError('It didn’t go through. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  const field = (k: keyof AgencyRequestInput, label: string, input: React.ReactNode, hint?: string) => (
    <label className="st-field">
      <span className="st-label">{label}</span>
      {input}
      {errors[k] ? <span className="ag-err" role="alert">{errors[k]}</span> : hint ? <span className="st-hint">{hint}</span> : null}
    </label>
  )
  const choice = (k: 'teamSize' | 'clients' | 'videoHours' | 'startWhen', list: readonly string[]) => (
    <select className="st-input" value={v[k]} onChange={set(k)} aria-invalid={!!errors[k]} data-empty={v[k] ? undefined : ''}>
      <option value="" disabled={!!v[k]}>Choose…</option>
      {list.map(o => <option key={o} value={o}>{o}</option>)}
    </select>
  )

  if (typeof document === 'undefined') return null
  return createPortal(
    <div className="cfm-backdrop fixed inset-0 flex items-center justify-center p-4" style={{ zIndex: 300 }}
      onPointerDown={e => { if (e.target === e.currentTarget) close() }}>
      <div role="dialog" aria-modal="true" aria-labelledby="ag-title" className="cfm-card am-sc-card ag-dialog st-billing" data-tone="warning">
        <div className="w-full flex items-center justify-between">
          <p id="ag-title" className="cfm-title" style={{ margin: 0 }}>{done ? 'Request sent' : 'Request Agency access'}</p>
          <button type="button" onClick={close} aria-label="Close" className="am-sc-close">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        {done ? (
          <div className="ag-done">
            <p>Thanks. We got your request, and someone from our team will get in touch {AGENCY_REPLY_WITHIN} to set up your Agency plan.</p>
            <p className="st-hint">We sent a copy to your email. Until then you can keep using Shortcut as you do now.</p>
            <button type="button" className="st-btn st-btn-lime" onClick={onClose}>Done</button>
          </div>
        ) : (
          <form className="ag-form" onSubmit={submit} noValidate>
            <p className="st-hint" style={{ margin: 0 }}>Tell us about your team and what you need. We&apos;ll set up a plan that fits and get in touch {AGENCY_REPLY_WITHIN}.</p>
            <div className="ag-grid">
              {field('company', 'Agency or company name', <input className="st-input" value={v.company} onChange={set('company')} maxLength={120} autoFocus aria-invalid={!!errors.company} />)}
              {field('name', 'Your name', <input className="st-input" value={v.name} onChange={set('name')} maxLength={80} autoComplete="name" aria-invalid={!!errors.name} />)}
              {field('phone', 'Phone', <input className="st-input" value={v.phone} onChange={set('phone')} maxLength={20} inputMode="tel" autoComplete="tel" placeholder="+91 98765 43210" aria-invalid={!!errors.phone} />)}
              {field('website', 'Website or social page', <input className="st-input" value={v.website} onChange={set('website')} maxLength={200} placeholder="Optional" />)}
              {field('teamSize', 'Team size', choice('teamSize', TEAM_SIZES))}
              {field('clients', 'Clients or brands you handle', choice('clients', CLIENT_COUNTS))}
              {field('videoHours', 'Video a month, roughly', choice('videoHours', VIDEO_HOURS))}
              {field('clipsPerMonth', 'Clips a month, roughly', <input className="st-input" value={v.clipsPerMonth} onChange={set('clipsPerMonth')} maxLength={20} placeholder="Optional, e.g. 200" />)}
              {field('languages', 'Languages of your videos', <input className="st-input" value={v.languages} onChange={set('languages')} maxLength={120} placeholder="e.g. Telugu, Hindi, English" />)}
              {field('startWhen', 'When do you want to start?', choice('startWhen', START_WHEN))}
            </div>
            <label className="ag-check">
              <input type="checkbox" checked={v.whatsapp} onChange={set('whatsapp')} />
              <span>You can reach me on WhatsApp on this number</span>
            </label>
            {field('message', 'Anything else we should know?', <textarea className="st-input" rows={3} value={v.message} onChange={set('message')} maxLength={1500} placeholder="Optional: the kind of videos, how your team works, what you need from us" />)}
            {/* (a spam trap: hidden from people, filled in by scripts) */}
            <input className="ag-trap" tabIndex={-1} autoComplete="off" aria-hidden="true" value={fax} onChange={e => setFax(e.target.value)} name="fax" />
            {error && <p className="st-err" role="alert">{error}</p>}
            <div className="ag-actions">
              <button type="button" className="st-btn st-btn-ghost" onClick={close} disabled={busy}>Cancel</button>
              <button type="submit" className="st-btn st-btn-lime" disabled={busy}>{busy ? 'Sending…' : 'Send request'}</button>
            </div>
          </form>
        )}
      </div>
    </div>,
    document.body,
  )
}
