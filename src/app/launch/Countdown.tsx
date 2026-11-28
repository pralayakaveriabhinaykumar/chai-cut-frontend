'use client'

import { useEffect, useRef, useState } from 'react'
import { splitLeft } from '@/lib/launchGate'

/*
 * The launch countdown (design: user, 2026-11-28 — a big-teaser mood in Shortcut's own style: dark, metal and
 * lime). Three acts on one page:
 *  1. the countdown — metal numbers rolling like a counter, the seconds charged lime, the panda waiting
 *  2. the last ten seconds — everything else fades, cinema bars close in, one huge number slams in each second
 *  3. zero — the panda bows its head, looks up and throws its arms wide, a flash, the logo snaps together, "SHORTCUT" rises, Get started
 * The clock is Abhi's, unchanged: the SERVER's time (written into the page, then /api/launch-time timed there and
 * back, asked again every few minutes; a moved launch reloads the page). At zero the reveal plays, then the page
 * reloads into the open site (the middleware checks the same moment).
 * Local test (dev server only, never the live site): ?test-end jumps to 15 seconds before the launch.
 * The panda clips: public/launch/wait(-m).mp4 (waiting) and reveal(-m).mp4 (zero).
 */

const RESYNC_MS = 5 * 60 * 1000
/** How long the reveal plays before the page opens the site */
const REVEAL_MS = 9500   // (the panda's suspense 2.7 s, the flash, the name and Get started ~6 s)
const TEST = process.env.NODE_ENV === 'development'

type Stage = 'count' | 'final' | 'reveal'

/** One digit: a column 0–9 that rolls to its number; a hidden 0 gives the box its width (no digit is cut) */
function Digit({ n }: { n: number }) {
  return (
    <span className="ln-d">
      <i className="ln-ghost" aria-hidden>0</i>
      <span className="ln-col" style={{ transform: `translateY(${-n}em)` }}>
        {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(d => <i key={d}>{d}</i>)}
      </span>
    </span>
  )
}

function Unit({ value, label, sec, tick }: { value: number; label: string; sec?: boolean; tick?: number }) {
  const s = String(value).padStart(2, '0')
  return (
    <div className={`ln-unit${sec ? ' ln-sec' : ''}`}>
      {/* (the seconds: a new key each second replays the lime charge) */}
      <div className="ln-digits" key={sec ? tick : undefined} aria-hidden>
        {s.split('').map((d, i) => <Digit key={s.length - i} n={+d} />)}
      </div>
      <span className="ln-label" aria-hidden>{label}</span>
    </div>
  )
}

export function Countdown({ launchAt: realAt, serverNow, when, tagline }: {
  launchAt: number; serverNow: number; when: React.ReactNode; tagline: string
}) {
  const [launchAt, setLaunchAt] = useState(realAt)
  const test = useRef(false)
  const [left, setLeft] = useState(() => realAt - serverNow)
  const startedLive = useRef(realAt - serverNow <= 0)
  const offset = useRef<number | null>(null)
  const firstServerNow = useRef(serverNow)

  // (local test: ?test-end → 15 s before the launch, on this device's clock)
  useEffect(() => {
    if (TEST && new URLSearchParams(window.location.search).has('test-end')) {
      test.current = true; offset.current = 0; setLaunchAt(Date.now() + 15_000)
    }
  }, [])

  useEffect(() => {
    if (offset.current === null) offset.current = firstServerNow.current - Date.now()
    let stopped = false
    const tick = () => setLeft(launchAt - (Date.now() + (offset.current ?? 0)))
    const sync = async () => {
      if (test.current) return
      try {
        const sent = Date.now()
        const res = await fetch('/api/launch-time', { cache: 'no-store' })
        const back = Date.now()
        const body = await res.json() as { now?: unknown; at?: unknown }
        if (stopped || typeof body.now !== 'number') return
        if (body.at !== launchAt) { window.location.reload(); return }
        offset.current = body.now + (back - sent) / 2 - back
        tick()
      } catch { /* offline for a moment: keep the last guess */ }
    }
    tick(); sync()
    const tickId = setInterval(tick, 200)
    const syncId = setInterval(sync, RESYNC_MS)
    return () => { stopped = true; clearInterval(tickId); clearInterval(syncId) }
  }, [launchAt])

  const t = splitLeft(left)
  const stage: Stage = t.total === 0 ? 'reveal' : t.total <= 10 ? 'final' : 'count'

  // the stage on the page root, so the whole room (bars, beams, embers, panda) follows it
  useEffect(() => { document.querySelector('.ln-root')?.setAttribute('data-stage', stage) }, [stage])

  // zero: play the reveal, then open the site (not when the page came already past zero: no reload loop;
  // not in the local test: it stays on the reveal)
  useEffect(() => {
    if (stage !== 'reveal' || startedLive.current || test.current) return
    const id = setTimeout(() => window.location.reload(), REVEAL_MS)
    return () => clearTimeout(id)
  }, [stage])

  const spoken = `${t.days} days, ${t.hours} hours, ${t.minutes} minutes left`
  return (
    <>
      <main className="ln-center">
        <p className="ln-eyebrow">Shortcut · Launch countdown</p>
        {/* the waiting panda stands left of the headline's first letter (phones: above it) — LaunchScene plays it */}
        <div className="ln-head">
          <div className="ln-wait" aria-hidden>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/auth/panda/poster.webp" alt="" />
            <video muted playsInline loop preload="none" />
          </div>
          <h1 className="ln-title">Everything changes.</h1>
        </div>
        <div className="ln-timer" role="timer" aria-label={spoken}>
          <Unit value={t.days} label={t.days === 1 ? 'Day' : 'Days'} />
          <span className="ln-sep" aria-hidden><i /><i /></span>
          <Unit value={t.hours} label="Hours" />
          <span className="ln-sep" aria-hidden><i /><i /></span>
          <Unit value={t.minutes} label="Minutes" />
          <span className="ln-sep" aria-hidden><i /><i /></span>
          <Unit value={t.seconds} label="Seconds" sec tick={t.total} />
        </div>
        <p className="ln-when">{when}</p>
        <p className="ln-tagline">{tagline}</p>
      </main>

      {/* the last ten seconds: one huge number, a ring, a light sweep (a new key each second replays them) */}
      <div className="ln-big" aria-hidden>
        {stage === 'final' && <><b key={t.total}>{t.total}</b><span className="ln-ring" key={`r${t.total}`} /></>}
      </div>

      {/* zero */}
      <div className="ln-reveal" role="status">
        {stage === 'reveal' && (
          <div className="ln-rv-title">
            <svg className="ln-rv-mark" viewBox="0 0 102 118" aria-hidden>
              <path className="ln-h1" d="M36 2H92Q98 2 94 6L34 66A32 32 0 0 1 36 2Z" />
              <path className="ln-h2" d="M66 116H10Q4 116 8 112L68 52A32 32 0 0 1 66 116Z" />
            </svg>
            <p className="ln-rv-name">Shortcut</p>
            <p className="ln-rv-sub">The shortcut to short form is <strong>live</strong>.</p>
            <a className="ln-rv-cta" href="/">
              Get started
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12h14M13 6l6 6-6 6" /></svg>
            </a>
          </div>
        )}
      </div>
    </>
  )
}
