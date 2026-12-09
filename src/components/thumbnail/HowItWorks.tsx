'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import '@/components/editor/toolHints.css'
import './howItWorks.css'

// ── How the thumbnail maker works, as a loop (user, 2026-12-09) ───────────────
// Shown in the editor's Thumbnail tool before the first Make thumbnail (and again from "How it works"). Drawn like
// Make my clips' progress loops (clips/MmcProgress.tsx): the timeline tools' 216 × 120 stage, an illustrated picture,
// no real person's face or words, in English (user, 2026-12-09). Five scenes, one after another; a dot picks one.
// Nothing in it is live: it costs nothing. Reduced motion: each scene still, picked by its dot.

const STAGE_W = 216, STAGE_H = 120
const SCENES: Array<{ title: string; text: string; s: number }> = [
  { title: 'Reads what is said', text: 'Goes through the clip’s captions and picks the line that makes people stop scrolling.', s: 4.2 },
  { title: 'Finds the best photo', text: 'Checks every moment near that line: sharp, eyes open, the right expression.', s: 4 },
  { title: 'Cuts the person out', text: 'Removes the background, so the person fits any style.', s: 3.6 },
  { title: 'Makes 20 covers', text: 'The 6 styles that suit your clip come first. AI never draws the letters, so every language comes out right.', s: 4.2 },
  { title: 'Make it yours', text: 'Move, resize or delete anything. Add text, photos, stickers, circles and arrows.', s: 4.6 },
]

/** A person on a sky, no face */
function Person({ sun = true, ground = true }: { sun?: boolean; ground?: boolean }) {
  return <><span className="tnv-sky" />{sun && <span className="tnv-sun" />}{ground && <span className="tnv-ground" />}<span className="tnv-head" /><span className="tnv-body" /></>
}

const LINES = ['So I started saving every month', 'This one habit changed my life', 'And you can start it today']
const COVERS: Array<{ bg: string; word: React.ReactNode; top: number }> = [
  { bg: 'radial-gradient(circle at 50% 30%, #e3202c, #5c0610)', top: 40, word: <em style={{ position: 'static', display: 'inline-block', background: '#ffd60a', color: '#000', padding: '0 2px', borderRadius: 2 }}>ONE HABIT</em> },
  { bg: '#ffd60a', top: 42, word: <em style={{ position: 'static', color: '#fff', background: '#111', display: 'inline-block', padding: '0 2px', borderRadius: 2 }}>MY SECRET</em> },
  { bg: 'linear-gradient(#1246ff, #050b3a)', top: 6, word: <em style={{ position: 'static', color: '#d6f23a', fontSize: 9 }}>HABIT</em> },
  { bg: '#0d0f0a', top: 42, word: <em style={{ position: 'static', color: '#fff', borderBottom: '1.5px solid #ff2a2a' }}>DO THIS</em> },
  { bg: 'radial-gradient(circle at 50% 40%, #8a3dff, #17044d)', top: 6, word: <em style={{ position: 'static', color: '#2a0a78', background: '#ffd60a', display: 'inline-block', padding: '0 2px', borderRadius: 2 }}>WHY?</em> },
]

/** One scene's picture (exported for the look checks) */
export function Scene({ n }: { n: number }) {
  switch (n) {
    case 0: return (<>
      {LINES.map((l, i) => <span key={l} className="tnv-line" data-best={i === 1 || undefined} style={{ top: 12 + i * 32 }}>{l}</span>)}
      <span className="tnv-scan" />
      <span className="tnv-best">{LINES[1]}<b>BEST LINE</b></span>
    </>)
    case 1: return (<>
      {[0, 1, 2, 3, 4].map(i => (
        <span key={i} className="tnv-fr tnv-shot" data-pick={i === 2 || undefined} style={{ left: 14 + i * 39 }}>
          <Person sun={false} />
          <span className="tnv-face" style={{ animationDelay: `calc(var(--th-d) * ${0.04 + i * 0.1})` }} />
        </span>
      ))}
      <span className="tnv-tick" style={{ left: 107, top: 3 }}>✓</span>
      <span className="tnv-sweep2" />
      {([['Sharp', 0.86], ['Eyes open', 0.95], ['Expression', 0.9]] as const).map(([name, v], i) => (
        <span key={name} className="tnv-score" style={{ left: 14 + i * 66, ['--v' as string]: v }}>{name}<i /></span>
      ))}
    </>)
    case 2: return (<>
      <span className="tnv-scissors" aria-hidden="true">✂</span>
      <span className="tnv-cut">
        <span className="tnv-cut-bg"><span className="tnv-sky" /><span className="tnv-sun" /><span className="tnv-ground" /></span>
        <span className="tnv-who"><span className="tnv-head" /><span className="tnv-body" /></span>
        <span className="tnv-cut-sweep" />
      </span>
      <span className="tnv-done">✓ Cut out</span>
    </>)
    case 3: return (<>
      {COVERS.map((c, i) => (
        <span key={i} className="tnv-cover" data-first={i === 0 || undefined} style={{ left: 12 + i * 40, background: c.bg, ['--dl' as string]: i * 0.07 }}>
          <span className="tnv-head" style={{ background: '#3f3f46' }} /><span className="tnv-body" style={{ background: '#3f3f46' }} />
          <span className="tnv-word" style={{ top: c.top }}>{c.word}</span>
        </span>
      ))}
      <span className="tnv-note">The best for your clip first</span>
      <span className="tnv-more">+15 more</span>
    </>)
    default: return (<>
      {([['✥ Move', 'tnv-chip-move'], ['T  Add text', 'tnv-chip-none'], ['☺ Sticker', 'tnv-chip-sticker'], ['◯ Circle', 'tnv-chip-circle']] as const).map(([t, a], i) => (
        <span key={t} className="tnv-chip" style={{ top: 18 + i * 22, ['--chip' as string]: a }}>{t}</span>
      ))}
      <span className="tnv-phone">
        <span className="tnv-head" style={{ background: '#27272a' }} /><span className="tnv-body" style={{ background: '#27272a' }} />
        <span className="tnv-big"><em>ONE HABIT</em><i /></span>
        <span className="tnv-small">CHANGED MY LIFE</span>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="tnv-sticker" src="/thumbnail/stickers/rocket.webp" alt="" style={{ position: 'absolute' }} />
        <svg className="tnv-ring" viewBox="0 0 26 26" aria-hidden="true" style={{ position: 'absolute' }}><circle cx="13" cy="13" r="11" /></svg>
      </span>
      <svg className="tnv-cursor" viewBox="0 0 24 24" aria-hidden="true" style={{ position: 'absolute' }}><path d="M4 2l16 9-7 2-3 7z" fill="#fff" stroke="#000" strokeWidth="1.5" strokeLinejoin="round" /></svg>
    </>)
  }
}

export function HowItWorks() {
  const [n, setN] = useState(0)
  const [still, setStill] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const [k, setK] = useState(1)

  useEffect(() => { setStill(window.matchMedia('(prefers-reduced-motion: reduce)').matches) }, [])
  // One scene after another (a dot picked starts the count again from there)
  useEffect(() => {
    if (still) return
    const t = setTimeout(() => setN(i => (i + 1) % SCENES.length), SCENES[n].s * 1000)
    return () => clearTimeout(t)
  }, [n, still])
  // The stage is drawn 216 × 120 and scaled to the sidebar's width
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const fit = () => setK(el.clientWidth / STAGE_W || 1)
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const s = SCENES[n]
  return (
    <div className="flex flex-col gap-2.5" aria-label="How the thumbnail maker works">
      <div ref={box} className="relative w-full overflow-hidden rounded-[9px]" style={{ aspectRatio: `${STAGE_W} / ${STAGE_H}`, background: '#0b0b0d' }}>
        <div className="absolute left-0 top-0" style={{ width: STAGE_W, height: STAGE_H, transform: `scale(${k})`, transformOrigin: '0 0' }}>
          <div key={n} className="th-stage tnv tnv-in" data-still={still || undefined} style={{ ['--th-d' as string]: `${s.s}s` }} role="img" aria-label={s.title}>
            <div className="th-loop"><Scene n={n} /></div>
          </div>
        </div>
      </div>
      <div aria-live="polite">
        <p className="text-[13px] font-bold" style={{ color: 'var(--ed-text, #fff)' }}><span style={{ color: '#c8ff00' }}>{n + 1}</span> · {s.title}</p>
        <p className="mt-1 text-[12px] leading-relaxed min-h-[3.2em]" style={{ color: 'rgb(var(--ed-fg, 255 255 255) / 0.6)' }}>{s.text}</p>
      </div>
      <div className="tnv-dots" data-still={still || undefined}>
        {SCENES.map((x, i) => (
          <button key={x.title} type="button" aria-label={`Step ${i + 1}: ${x.title}`} aria-current={n === i || undefined} onClick={() => setN(i)}
            data-state={i < n ? 'done' : i === n ? 'on' : undefined} style={{ ['--d' as string]: `${x.s}s` }} />
        ))}
      </div>
    </div>
  )
}
