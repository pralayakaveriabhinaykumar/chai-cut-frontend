'use client'

import { useEffect, useRef } from 'react'

/*
 * The room the countdown plays in (launch.css): a green-tinted gloom, two slow light beams, sparks drifting up,
 * film grain, a dark edge; cinema bars that close in for the last ten seconds; the panda waiting in the corner,
 * and at zero the panda throwing its arms wide, then a flash. It follows the stage Countdown writes on .ln-root
 * (data-stage: count / final / reveal). Reduced motion: no sparks, no videos (the still panda), no flash.
 * Panda clips (public/launch): wait(-m).mp4 loops in the corner; reveal(-m).mp4 plays once at zero.
 */
export function LaunchScene() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const pullRef = useRef<HTMLVideoElement>(null)

  // the sparks
  useEffect(() => {
    const cv = canvasRef.current
    if (!cv || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const cx = cv.getContext('2d')
    if (!cx) return
    const root = cv.closest('.ln-root')
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    let W = 0, H = 0, raf = 0
    const size = () => { W = cv.width = window.innerWidth * dpr; H = cv.height = window.innerHeight * dpr }
    size(); window.addEventListener('resize', size)
    type P = { x: number; y: number; r: number; vy: number; vx: number; a: number; f: number; lime: boolean }
    const spawn = (y?: number): P => ({ x: Math.random() * W, y: y ?? H + 10, r: (Math.random() * 1.6 + .4) * dpr, vy: (Math.random() * .35 + .12) * dpr,
      vx: (Math.random() - .5) * .25 * dpr, a: Math.random() * .6 + .25, f: Math.random() * 6.28, lime: Math.random() < .12 })
    const count = window.innerWidth < 640 ? 40 : 70
    const ps: P[] = Array.from({ length: count }, () => spawn(Math.random() * H))
    const frame = () => {
      cx.clearRect(0, 0, W, H)
      const fast = root?.getAttribute('data-stage') === 'final' ? 2.2 : 1
      for (const p of ps) {
        p.y -= p.vy * fast; p.x += p.vx + Math.sin(p.f += .02) * .2
        if (p.y < -10) Object.assign(p, spawn())
        const fl = .6 + .4 * Math.sin(p.f * 3)
        cx.beginPath(); cx.arc(p.x, p.y, p.r, 0, 6.29)
        cx.fillStyle = p.lime ? `rgba(200,255,0,${p.a * fl * .55})` : `rgba(255,230,190,${p.a * fl * .4})`
        cx.shadowColor = 'rgba(255,240,210,.45)'; cx.shadowBlur = 8 * dpr; cx.fill()
      }
      raf = requestAnimationFrame(frame)
    }
    const onVis = () => { cancelAnimationFrame(raf); if (!document.hidden) raf = requestAnimationFrame(frame) }
    raf = requestAnimationFrame(frame)
    document.addEventListener('visibilitychange', onVis)
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', size); document.removeEventListener('visibilitychange', onVis) }
  }, [])

  // the panda: waiting (a loop), then at zero the reveal — and the flash right as its arms open
  useEffect(() => {
    const root = document.querySelector('.ln-root')
    const wait = document.querySelector<HTMLVideoElement>('.ln-wait video'), pull = pullRef.current
    if (!root || !wait || !pull) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const phone = window.matchMedia('(max-width: 899px)').matches
    if (reduced) return
    // (the countdown's own waiting clip: Kling 5906 — looks around, taps its foot, folds its arms; a seamless loop)
    wait.src = phone ? '/launch/wait-m.mp4' : '/launch/wait.mp4'
    wait.play().then(() => wait.setAttribute('data-on', '')).catch(() => {})
    // (the countdown's own reveal: Kling 5944 — head down, looks up, throws both arms wide)
    pull.src = phone ? '/launch/reveal-m.mp4' : '/launch/reveal.mp4'
    pull.load()
    let timers: number[] = []
    const onStage = () => {
      if (root.getAttribute('data-stage') !== 'reveal' || root.hasAttribute('data-pulled')) return
      root.setAttribute('data-pulled', '')
      pull.currentTime = 0; pull.playbackRate = 1.15
      pull.play().then(() => pull.setAttribute('data-on', '')).catch(() => {})
      // (its arms open 3.1 s into the clip, 2.7 s at 1.15×: the flash bursts right then, then the name)
      timers.push(window.setTimeout(() => root.setAttribute('data-flash', ''), 2700))
      timers.push(window.setTimeout(() => root.setAttribute('data-title', ''), 2900))
    }
    const mo = new MutationObserver(onStage)
    mo.observe(root, { attributes: true, attributeFilter: ['data-stage'] })
    onStage()
    return () => { mo.disconnect(); timers.forEach(clearTimeout); timers = [] }
  }, [])

  return (
    <>
      <div className="ln-scene" aria-hidden>
        <div className="ln-gloom" />
        <div className="ln-beam ln-b1" /><div className="ln-beam ln-b2" />
        {/* green smoke rolling along the floor */}
        <div className="ln-smoke"><i /><i /><i /><i /></div>
        <canvas ref={canvasRef} className="ln-embers" />
        <div className="ln-grain" />
        <div className="ln-vignette" />
      </div>
      <div className="ln-bar ln-bar-top" aria-hidden /><div className="ln-bar ln-bar-bot" aria-hidden />
      <div className="ln-pull" aria-hidden><video ref={pullRef} muted playsInline preload="none" /></div>
      <div className="ln-flash" aria-hidden />
    </>
  )
}
