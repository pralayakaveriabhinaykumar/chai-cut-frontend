'use client'

import { useEffect, useRef, useState } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import { PLANS } from '@/lib/plans'
import {
  TOPUP_PACKS, TRIAL_PACK, TRIAL_DAYS, TOPUP_CREDIT_DAYS, READING_CREDITS, CAPTION_CREDITS_PER_MINUTE, EXPORT_CREDITS_PER_MINUTE, packUses,
} from '@/lib/credits'
import { planCompareRows, everyPlanIncludes, creditPrices } from '@/lib/planFeatures'
import { AgencyCard } from '@/components/billing/AgencyRequest'
import { SAFETY_PER_DAY, CLIP_CREDITS } from '@/lib/aiLimits'
import { motion } from 'framer-motion'
import { LogIn } from 'lucide-react'
import { ClapIcon } from '@/components/ui/ClapIcon'
import { SiteFootLine } from '@/components/ui/SiteFootLine'
import { BrandLogo } from '@/components/ui/brand-logo'
import { PlanSymbol, type Tier } from '@/components/ui/account-menu'
import { CreditsBadge } from '@/components/ui/credits-badge'
import { useCredits } from '@/lib/useCredits'
import { buyCreditPack, loadCheckoutScript, CHECKOUT_SCRIPT } from '@/lib/razorpayCheckout'
import { PaymentsCards } from '@/components/billing/BillingCards'
import { CurrencySwitch } from '@/components/billing/CurrencySwitch'
import { useCurrency } from '@/lib/useCurrency'
import { formatMoney, packPriceMinor, planPriceMinor, type Currency } from '@/lib/currency'
import { askConfirm } from '@/components/notices/store'
import { AlertCard } from '@/components/notices/Notices'

// (user, 2026-11-16) No free plan: the Trial pack (paid once) comes first. Plans v2 (2026-11-21): Trial,
// Starter, Pro; Agency (not sold) shows only to someone still on it
const PLAN_ORDER = ['trial', 'starter', 'creator', 'agency'] as const

export default function PricingPage() {
  const { credits, refresh: refreshCredits } = useCredits()
  const { data: session } = useSession()
  const router = useRouter()
  const [loading, setLoading] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Signed in, two tabs (user, 2026-11-19): Plans, and Payments & invoices (#billing, so a link can open it):
  // payment history, and on Pro the company details for invoices
  const [tab, setTab] = useState<'plans' | 'billing'>('plans')
  const [paidKey, setPaidKey] = useState(0)
  // Sent here from Upload without a plan (?start=trial — user, 2026-12-02): the Trial card is scrolled to and glows a
  // few seconds, so it reads "start here"; the address is tidied (no ?start) so a reload doesn't do it again
  const [spot, setSpot] = useState<string | null>(null)
  // (once: React runs this twice in development, and the address is already tidied the second time — so its
  // timers aren't cleared on that re-run; after a real leave, setting state is a no-op)
  const spotRan = useRef(false)
  useEffect(() => {
    if (spotRan.current) return
    spotRan.current = true
    const q = new URLSearchParams(window.location.search)
    if (q.get('start') !== 'trial') return
    setSpot('trial')
    q.delete('start')
    window.history.replaceState(null, '', window.location.pathname + (q.toString() ? `?${q}` : '') + window.location.hash)
    window.setTimeout(() => document.getElementById('plan-trial')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 350)
    window.setTimeout(() => setSpot(null), 4200)
  }, [])
  useEffect(() => {
    const read = () => setTab(window.location.hash === '#billing' ? 'billing' : 'plans')
    read()
    window.addEventListener('hashchange', read)
    return () => window.removeEventListener('hashchange', read)
  }, [])
  const pickTab = (t: 'plans' | 'billing') => {
    setTab(t)
    window.history.replaceState(null, '', t === 'billing' ? '#billing' : window.location.pathname)
  }

  const [mine, setMine] = useState<{ plan: string; testMode: boolean; paymentsMode?: 'off' | 'mock' | 'test' | 'live'; testPack?: boolean; subscription: { status: string; expiresAt: string | null } | null; trial?: { used: boolean; active: boolean; endsAt: string | null }; currency?: Currency | null } | null>(null)
  useEffect(() => {
    if (!session) return
    fetch('/api/billing/plan').then(r => r.ok ? r.json() : null).then(d => d && setMine(d)).catch(() => {})
  }, [session])
  // Rupees or dollars (2026-11-22): the account's once it has paid, else the time zone's guess or the switch
  const { currency, setCurrency, locked, available } = useCurrency(mine?.currency ?? null)
  const price = (key: string) => { const m = planPriceMinor(key, currency); return m === null ? '' : formatMoney(m, currency) }

  async function handleSubscribe(planKey: string) {
    if (!session) { router.push('/login'); return }
    if (planKey === 'free') return
    // The Trial pack is paid once (an order, like a credit pack), not a subscription
    if (planKey === 'trial') { await handleTopup('trial'); return }
    setLoading(planKey)
    setError(null)
    try {
      const res = await fetch('/api/billing/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan: planKey, currency }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'Failed')
      if (data.test) { router.push('/dashboard'); return }   // a test copy without payments
      await openCheckout(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong')
    } finally {
      setLoading(null)
    }
  }

  /** Razorpay's payment window; after paying, the server checks the signature and turns the plan on */
  async function openCheckout(d: { subscriptionId: string; keyId: string; planName: string; email?: string; checkoutScript?: string }) {
    await loadCheckoutScript(d.checkoutScript ?? CHECKOUT_SCRIPT)
    await new Promise<void>((resolve, reject) => {
      const rz = new window.Razorpay({
        key: d.keyId,
        subscription_id: d.subscriptionId,
        name: 'Shortcut',
        description: `${d.planName} plan, monthly`,
        prefill: d.email ? { email: d.email } : undefined,
        theme: { color: '#c8ff00' },
        handler: async (r: { razorpay_payment_id: string; razorpay_subscription_id: string; razorpay_signature: string }) => {
          try {
            const res = await fetch('/api/billing/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(r) })
            const out = await res.json()
            if (!res.ok) throw new Error(out.error ?? 'The payment could not be verified. If money was taken, it will show here shortly.')
            router.push('/dashboard')
            resolve()
          } catch (e) { reject(e) }
        },
        modal: { ondismiss: () => resolve() },
      })
      rz.on('payment.failed', (f: { error?: { description?: string } }) => reject(new Error(f.error?.description ?? 'The payment failed. Please try again.')))
      rz.open()
    })
  }

  const [topupBusy, setTopupBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  /** Buying a credit pack: an order, Razorpay's payment window, then the server checks it and adds the credits */
  async function handleTopup(packKey: string) {
    if (!session) { router.push('/login'); return }
    setTopupBusy(packKey); setError(null); setNotice(null)
    try {
      const out = await buyCreditPack(packKey, currency)
      if (out) {
        setNotice(`${out.credits} credits added. You now have ${out.balance}.`)
        refreshCredits()
        setPaidKey(k => k + 1)
        // The Trial is on: straight to uploading
        if (packKey === 'trial') router.push('/dashboard')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong')
    } finally {
      setTopupBusy(null)
    }
  }

  // The plans on show: those sold (or the one the account is on). Agency is never among them: it always has its own
  // "Custom" card, also for an account on it (user, 2026-12-02: never its amount)
  const shown = PLAN_ORDER.filter(key => key !== 'agency' && ((PLANS[key].sold && planPriceMinor(key, currency) !== null) || mine?.plan === key))

  // Back (user, 2026-12-02): to the page before (the dashboard, after Upload) when that was this site; opened straight
  // here, or from another site: the dashboard when signed in, else the home page
  function goBack() {
    let fromHere = false
    try { fromHere = !!document.referrer && new URL(document.referrer).origin === window.location.origin } catch { /* no referrer */ }
    if (fromHere && window.history.length > 1) router.back()
    else router.push(session ? '/dashboard' : '/')
  }

  async function cancel() {
    if (!await askConfirm({ title: 'Stop renewing?', body: 'You keep your plan until the month you paid for ends.', confirmLabel: 'Stop renewing', cancelLabel: 'Keep it' })) return
    setError(null)
    const res = await fetch('/api/billing/cancel', { method: 'POST' })
    const out = await res.json().catch(() => ({}))
    if (!res.ok) { setError(out.error ?? 'Could not cancel'); return }
    setMine(m => m && { ...m, subscription: { status: 'cancelled', expiresAt: out.endsAt ?? m.subscription?.expiresAt ?? null } })
  }

  return (
    <div className="min-h-screen" style={{ background: '#0d0d0d' }}>
      {/* (wide screens: no grey strip or line, the logo where every other page's is, like the login bar — user,
          2026-12-04; phones keep the strip: .pp-topbar in globals.css) */}
      <nav className="pp-topbar flex items-center justify-between px-6 py-3 border-b">
        {/* Same animated logo as every other page; colours pinned because this header is always dark */}
        <a href={session ? '/dashboard' : '/'} aria-label={session ? 'Shortcut dashboard' : 'Shortcut home'} style={{ '--text': '#F4F4F5', '--logo': '#C8FF00', textDecoration: 'none' } as React.CSSProperties}>
          <BrandLogo shine />
        </a>
        {/* Open signed out too (Razorpay's website review): a way in instead of the credits */}
        {!session && (
          // (the landing page's Log in, the same look and hover — user 2026-11-29)
          <a href="/login" className="pp-login">
            <span className="pp-login-icon" aria-hidden><span className="pp-login-bob"><LogIn className="pp-login-arrow" /><ClapIcon className="pp-login-clap" /></span></span>
            <span className="pp-login-label">Sign in</span>
          </a>
        )}
        {session && (
          <div className="flex items-center gap-2" style={{ color: 'rgba(255,255,255,0.8)' }}>
          <CreditsBadge credits={credits} />
          <a href="/dashboard" className="text-xs px-3 py-1.5 rounded-lg" style={{ color: 'rgba(255,255,255,0.4)', background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.1)' }}>
            Dashboard
          </a>
          </div>
        )}
      </nav>

      <main className="relative max-w-5xl mx-auto px-4 sm:px-6 pt-10 pb-20">
        <button type="button" className="pp-back" onClick={goBack}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M19 12H5M11 6l-6 6 6 6" /></svg>
          Back
        </button>
        {/* (open signed out too, for Razorpay's review: then only the plans, no tabs) */}
        {session && (
          <div className="flex justify-center mb-10">
            <div className="st-tabs" role="tablist" aria-label="Plans and billing">
              <button type="button" role="tab" className="st-tab" aria-selected={tab === 'plans'} onClick={() => pickTab('plans')}>Plans</button>
              <button type="button" role="tab" className="st-tab" aria-selected={tab === 'billing'} onClick={() => pickTab('billing')}>Payments &amp; invoices</button>
            </div>
          </div>
        )}

        {session && tab === 'billing' ? <PaymentsCards reloadKey={paidKey} /> : <div className="st-billing flex flex-col gap-6">
        {/* (user, 2026-11-21: "a lot and useless"; the Buy credits page's look, simple, and the plans told apart):
            the plans as cards like the credit packs, only what differs on each; what every plan has said once; the
            prices short; packs one line to Buy credits */}
        <header className="text-center">
          <h1 className="st-title">Plans</h1>
          <p className="st-sub">Every plan gives you credits to spend on anything: reading videos, AI clips, captions and exports. Start with the Trial, then pick the plan that fits how much you make.</p>
        </header>

        {mine?.testMode && <div className="st-alert" style={{ color: '#f59e0b', background: 'rgba(245,158,11,0.08)' }}>Test mode: Subscribe turns the plan on at once with no payment.</div>}
        {mine?.paymentsMode === 'mock' && <div className="st-alert" style={{ color: '#6cb3ff', background: 'rgba(51,149,255,0.08)' }}>Dummy payments: this runs with dummy Razorpay keys. Nothing is charged.</div>}
        {mine?.paymentsMode === 'test' && <div className="st-alert" style={{ color: '#6cb3ff', background: 'rgba(51,149,255,0.08)' }}>Razorpay test mode: use Razorpay&apos;s test cards. Nothing real is charged.</div>}
        {mine?.subscription && (
          <p className="st-hint text-center" style={{ margin: 0 }}>
            {mine.subscription.status === 'cancelled'
              ? `Your plan ends on ${mine.subscription.expiresAt ? new Date(mine.subscription.expiresAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }) : 'the last day of this month'}. `
              : `Renews${mine.subscription.expiresAt ? ` on ${new Date(mine.subscription.expiresAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}` : ''}. `}
            {mine.subscription.status !== 'cancelled' && <button type="button" onClick={cancel} className="st-link">Cancel subscription</button>}
          </p>
        )}
        <CurrencySwitch currency={currency} onChange={setCurrency} locked={locked} available={available} />
        {notice && <p className="st-ok text-center" role="status">{notice}</p>}
        {error && <AlertCard className="max-w-xl w-full mx-auto" symbol="card" title="That didn’t go through" detail={error} onClose={() => setError(null)} />}

        <section className="st-card">
          {/* (user, 2026-12-02) Agency is asked for, not bought: always its own "Custom" column */}
          <div className={`st-plans pp-plans${shown.length + 1 > 3 ? ' has-4' : ''}`}>
            {shown.map((key, i) => {
              const plan = PLANS[key]
              const once = plan.oneTime
              const credits = once ? TRIAL_PACK.credits : plan.monthlyCredits
              const uses = packUses(credits, CLIP_CREDITS)
              const current = mine?.plan === key
              const popular = key === 'creator'
              const busy = loading === key || (once && topupBusy === 'trial')
              const n = (x: number) => x.toLocaleString('en-IN')
              return (
                <motion.div
                  key={key} id={`plan-${key}`}
                  initial={{ y: 40, opacity: 0 }}
                  whileInView={{ y: 0, opacity: 1 }}
                  viewport={{ once: true }}
                  transition={{ duration: 0.6, type: 'spring', stiffness: 100, damping: 20, delay: i * 0.12 }}
                  className={`pp-card relative flex flex-col rounded-2xl border p-6 text-left transition-colors ${once ? 'price-special' : popular ? 'price-popular' : 'border-[var(--border)] bg-[var(--card)] hover:border-[var(--border-strong)]'}${current ? ' is-current' : ''}${spot === key ? ' is-spot' : ''}`}
                >
                  {/* (the landing card's look — user 2026-11-28 — with this page's details: the edge light, the plan's
                      symbol, the price, the credits, what they make, the rows, the button) */}
                  {/* (user, 2026-12-02) every plan has the edge light; it runs only while the card is pointed at (globals.css) */}
                  {!once && <span className="pc-edge" aria-hidden="true" />}
                  {once && <span className="ps-edge" aria-hidden="true" />}
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="flex items-center gap-2.5 text-xl font-bold tracking-[-0.02em] text-[var(--text)]">
                      <span className={`price-sym${once ? ' price-sym-gold' : ''}${popular ? ' price-sym-lime' : ''}`} aria-hidden="true">
                        <PlanSymbol tier={key as Tier} size={15} className="price-sym-svg" />
                      </span>
                      {plan.name}
                    </h3>
                    {current ? <span className="pp-badge pp-badge-mine">Your plan</span>
                      : popular && <span className="pp-badge pc-badge">Most popular</span>}
                  </div>

                  <div className="mt-4 flex items-baseline gap-1.5">
                    <span className="text-4xl font-extrabold tracking-[-0.045em] text-[var(--text)] tabular-nums">{price(key)}</span>
                    <span className="text-base font-semibold text-[var(--muted)]">{once ? ' once' : '/month'}</span>
                  </div>

                  <div className="mt-5">
                    <p className="text-[15.5px] font-bold leading-snug text-[var(--text)]">{n(credits)} credits {once ? `for ${TRIAL_DAYS} days` : 'every month'}</p>
                    <p className="mt-1 text-sm text-[var(--muted)]"><b className="text-[var(--text)]">{n(uses.aiClips)}</b> AI clips <span className="text-[var(--dim)]">or</span> <b className="text-[var(--text)]">{n(uses.captionedMinutes)}</b> manual exports with captions</p>
                  </div>
                  {once && <div className="ps-perf" aria-hidden="true" />}

                  <dl className="pp-rows">
                    {planCompareRows(plan, currency).map(r => (
                      <div key={r.label} className={r.value === false ? 'is-off' : r.strong ? 'is-strong' : undefined}>
                        <dt>{r.label}</dt><dd>{r.value === false ? '—' : r.value}</dd>
                      </div>
                    ))}
                  </dl>

                  <div className="mt-auto pt-6">
                  {once ? (
                    current ? <span className="pp-state">Ends {mine?.trial?.endsAt ? new Date(mine.trial.endsAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : 'soon'}</span>
                      : mine && (mine.plan !== 'free' || mine.trial?.used) ? <span className="pp-state">{mine.plan !== 'free' ? 'You have a plan' : 'Trial used'}</span>
                      : <button type="button" className="pp-btn ps-btn" disabled={!!loading || !!topupBusy} onClick={() => handleSubscribe(key)}>
                          {busy ? 'Opening payment…' : `Start trial for ${price(key)}`}</button>
                  ) : current ? (
                    <span className="pp-state">{price(key)} a month</span>
                  ) : !plan.sold ? null : (
                    <button type="button" className={`pp-btn ${popular ? 'pp-btn-main' : 'pp-btn-ghost'}`} disabled={!!loading || !!topupBusy} onClick={() => handleSubscribe(key)}>
                      {busy ? 'Opening payment…' : `Choose ${plan.name}`}</button>
                  )}
                  </div>
                </motion.div>
              )
            })}
            <AgencyCard signedIn={!!session} current={mine?.plan === 'agency'} />
          </div>
          <p className="st-hint" style={{ margin: 0 }}>
            An AI clip is {CLIP_CREDITS} credits, from a video already read (reading is {READING_CREDITS} credits per 10 minutes of video). A manual export is a clip of up to a minute
            you cut yourself, with captions ({CAPTION_CREDITS_PER_MINUTE} credits) and the export ({EXPORT_CREDITS_PER_MINUTE}). {currency === 'INR' ? 'Prices include GST.' : 'Prices are in US dollars; your bank may add its own foreign-currency fee.'} Plans renew monthly and you can cancel
            anytime; unused credits roll over one month, and your Trial&apos;s unused credits move into your plan.
          </p>
        </section>

        <section className="st-card">
          <h2 className="st-card-title">Every plan includes</h2>
          <ul className="st-includes">{everyPlanIncludes().map(t => <li key={t}>{t}</li>)}</ul>
        </section>

        <section className="st-card">
          <h2 className="st-card-title">What a credit buys</h2>
          <ul className="st-prices">{creditPrices().map(p => <li key={p.name}><span>{p.name}</span><b>{p.price}</b></li>)}</ul>
          <p className="st-hint" style={{ margin: 0 }}>You see the price before every step. A job that fails gives its credits back.</p>
        </section>

        <section id="topups" className="st-card">
          <h2 className="st-card-title">Need more credits?</h2>
          <p className="st-hint" style={{ margin: 0 }}>
            Credit packs for paid plans, paid once, last {Math.round(TOPUP_CREDIT_DAYS / 30.4)} months:{' '}
            {TOPUP_PACKS.map(p => `${p.credits.toLocaleString('en-IN')} for ${formatMoney(packPriceMinor(p.key, currency) ?? 0, currency)}`).join(' · ')}.{' '}
            {session ? <a href="/billing#credits" className="st-link">Buy credits</a> : <a href="/login" className="st-link">Sign in to buy</a>}
          </p>
        </section>

        <p className="st-hint text-center" style={{ margin: 0 }}>
          A video gets at most 1 AI clip per minute of its length, and for safety one account can make up to {SAFETY_PER_DAY.aiClips} AI clips and read {SAFETY_PER_DAY.readingMinutes / 60} hours
          of video a day. Videos and their clips are deleted after the days shown (from each upload): you get an email a few days before. See our{' '}
          <a href="/refunds" className="st-link">Refund and Cancellation Policy</a>, <a href="/terms" className="st-link">Terms</a> and <a href="/privacy" className="st-link">Privacy Policy</a>.
        </p>
        </div>}
      </main>
      {/* (wide screens: the site's slim footer — user, 2026-12-04; phones as before) */}
      <footer className="site-foot pp-foot"><SiteFootLine /></footer>
    </div>
  )
}
