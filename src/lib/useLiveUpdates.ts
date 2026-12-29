'use client'

import { useEffect, useRef } from 'react'
import { isUuid, LIVE_FALLBACK_MS, WATCHDOG_MS, type LiveEvent } from './liveEvents'

/**
 * Live updates in the tab (spec 015 T072). Switch NEXT_PUBLIC_LIVE_UPDATES=on; unset, nothing here
 * runs and every progress check polls exactly as before.
 *
 * With it on, the tab keeps ONE stream (/api/events) while something is waiting on a job:
 * - stream up: the progress checks still run, but only every 30 s (the fallback); a job event makes
 *   them check at once (and once more 3 s later, in case its row changes just after the job's);
 * - stream down (an error, or nothing heard for 30 s): closed, and the checks go back to their
 *   normal rhythm at once; it is tried again after 30 s, 1, 2, 4, then every 5 min;
 * - hidden tab: the stream is closed (and the checks pause, as before); shown again: reopened.
 */

/** A browser EventSource as used here (a fake in tests) */
export type EventSourceLike = {
  addEventListener(type: string, fn: (e: { data: string }) => void): void
  close(): void
  onerror: ((e: unknown) => void) | null
}
/** The stream as the pollers see it: is it up, and its events (null = it went up or down) */
export type LiveSource = {
  up(): boolean
  subscribe(fn: (e: LiveEvent | null) => void): () => void
}
type Page = Pick<Document, 'hidden' | 'addEventListener' | 'removeEventListener'>

const RETRY_FIRST_MS = 30_000
const RETRY_MAX_MS = 5 * 60_000
/** A stream up this long that then ends was fine (the server ends each one after 10 min): reopened at once */
const RAN_FINE_MS = 60_000
const REOPEN_MS = 1000
/** Events in a burst make one check */
export const EVENT_DELAY_MS = 300
/** The extra check after an event */
export const FOLLOW_UP_MS = 3000

/** A job event from the stream; anything else is null */
export function parseLiveEvent(data: string): LiveEvent | null {
  let o: unknown
  try { o = JSON.parse(data) } catch { return null }
  if (!o || typeof o !== 'object') return null
  const r = o as Record<string, unknown>
  if (!isUuid(r.id) || typeof r.kind !== 'string' || typeof r.status !== 'string') return null
  const e: LiveEvent = { id: r.id, kind: r.kind, status: r.status }
  if (isUuid(r.videoId)) e.videoId = r.videoId
  if (isUuid(r.clipId)) e.clipId = r.clipId
  if (typeof r.pct === 'number' && Number.isFinite(r.pct)) e.pct = r.pct
  return e
}

export function createLiveStream(opts: { open: (url: string) => EventSourceLike; page: Page; url?: string }): LiveSource {
  const url = opts.url ?? '/api/events'
  const page = opts.page
  const listeners = new Set<(e: LiveEvent | null) => void>()
  let es: EventSourceLike | null = null
  let isUp = false
  let upSince = 0
  let failures = 0
  let watchdog: ReturnType<typeof setTimeout> | null = null
  let retry: ReturnType<typeof setTimeout> | null = null

  const notify = (e: LiveEvent | null) => { for (const fn of [...listeners]) { try { fn(e) } catch { /* one listener can't stop the rest */ } } }
  const setUp = (v: boolean) => { if (isUp !== v) { isUp = v; notify(null) } }
  const clearRetry = () => { if (retry) clearTimeout(retry); retry = null }
  const armWatchdog = () => { if (watchdog) clearTimeout(watchdog); watchdog = setTimeout(() => drop(true), WATCHDOG_MS) }

  function connect() {
    if (es || listeners.size === 0 || page.hidden) return
    clearRetry()
    let s: EventSourceLike
    try { s = opts.open(url) } catch { failures++; scheduleRetry(); return }
    es = s
    s.addEventListener('hello', () => { if (es !== s) return; armWatchdog(); upSince = Date.now(); setUp(true) })
    s.addEventListener('ping', () => { if (es === s) armWatchdog() })
    s.addEventListener('job', m => {
      if (es !== s) return
      armWatchdog()
      const e = parseLiveEvent(m.data)
      if (e) notify(e)
    })
    s.onerror = () => { if (es === s) drop(true) }
    armWatchdog()
  }

  function scheduleRetry(ms?: number) {
    clearRetry()
    if (listeners.size === 0 || page.hidden) return
    const wait = ms ?? Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** Math.max(0, failures - 1))
    retry = setTimeout(() => { retry = null; connect() }, wait)
  }

  function drop(failed: boolean) {
    if (watchdog) clearTimeout(watchdog)
    watchdog = null
    if (es) { es.onerror = null; try { es.close() } catch { /* closed */ } es = null }
    const ranFine = isUp && Date.now() - upSince >= RAN_FINE_MS
    setUp(false)
    if (!failed) return
    if (ranFine) { failures = 0; scheduleRetry(REOPEN_MS) } else { failures++; scheduleRetry() }
  }

  const onVisibility = () => {
    if (page.hidden) { clearRetry(); drop(false) } else connect()
  }

  return {
    up: () => isUp,
    subscribe(fn) {
      listeners.add(fn)
      if (listeners.size === 1) page.addEventListener('visibilitychange', onVisibility)
      connect()
      return () => {
        if (!listeners.delete(fn) || listeners.size > 0) return
        page.removeEventListener('visibilitychange', onVisibility)
        clearRetry()
        drop(false)
        failures = 0
      }
    },
  }
}

let tabStream: LiveSource | null = null
/** The tab's one stream */
function tabLiveStream(): LiveSource {
  tabStream ??= createLiveStream({ open: u => new EventSource(u) as unknown as EventSourceLike, page: document })
  return tabStream
}

/** The live source when the switch is 'on' (and the browser has EventSource); otherwise none: poll as before */
export function liveSourceFor(flag: string | undefined, make: () => LiveSource = tabLiveStream): LiveSource | undefined {
  if (flag !== 'on') return undefined
  if (make === tabLiveStream && typeof EventSource === 'undefined') return undefined
  return make()
}

/** The switch as built into the page (Next puts NEXT_PUBLIC_ values in at build time) */
export const liveSource = () => liveSourceFor(process.env.NEXT_PUBLIC_LIVE_UPDATES)

/**
 * Runs `run` paced by the stream: `delay()` apart while it's down, 30 s apart while it's up, soon
 * after each event. With `page`, nothing runs while the tab is hidden and it checks at once when
 * shown (as startPolling). A check still running is never started twice. Returns its stop.
 */
export function startLivePaced(opts: { run: () => unknown; delay: () => number; live: LiveSource; page?: Page }): () => void {
  const { live, page } = opts
  let timer: ReturnType<typeof setTimeout> | null = null
  let running = false
  let stopped = false
  let again = false
  let followUp = false

  const schedule = (ms: number) => {
    if (timer) clearTimeout(timer)
    timer = null
    if (stopped || page?.hidden) return
    timer = setTimeout(run, ms)
  }
  const next = () => {
    if (again) { again = false; return schedule(EVENT_DELAY_MS) }
    const base = opts.delay()
    if (followUp) { followUp = false; return schedule(Math.min(FOLLOW_UP_MS, base)) }
    schedule(live.up() ? Math.max(base, LIVE_FALLBACK_MS) : base)
  }
  async function run() {
    timer = null
    if (stopped) return
    if (running) { again = true; return }
    running = true
    try { await opts.run() } catch { /* a failed check waits for the next one */ }
    running = false
    next()
  }
  const unsubscribe = live.subscribe(e => {
    if (stopped || page?.hidden) return
    if (e) {
      followUp = true
      if (running) again = true
      else schedule(EVENT_DELAY_MS)
    } else if (!live.up() && !running) {
      schedule(0)
    }
  })
  const onVisibility = () => {
    if (!page) return
    if (page.hidden) { if (timer) clearTimeout(timer); timer = null }
    else if (!timer && !running) run()
  }
  page?.addEventListener('visibilitychange', onVisibility)
  next()
  return () => {
    stopped = true
    if (timer) clearTimeout(timer)
    unsubscribe()
    page?.removeEventListener('visibilitychange', onVisibility)
  }
}

/**
 * setInterval for a progress check: with the switch unset it IS setInterval(fn, ms); with it on,
 * paced by the stream (startLivePaced). Stop it with `.stop()`.
 */
export function liveInterval(fn: () => unknown, ms: number, live: LiveSource | undefined = liveSource()): { stop: () => void } {
  if (!live) {
    const id = setInterval(fn, ms)
    return { stop: () => clearInterval(id) }
  }
  return { stop: startLivePaced({ run: fn, delay: () => ms, live }) }
}

/** Calls `onEvent` for each of this person's job events while `active` (switch off: never) */
export function useLiveUpdates(onEvent: (e: LiveEvent) => void, active = true) {
  const latest = useRef(onEvent)
  latest.current = onEvent
  useEffect(() => {
    const live = active ? liveSource() : undefined
    return live?.subscribe(e => { if (e) latest.current(e) })
  }, [active])
}
