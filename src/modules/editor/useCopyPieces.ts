'use client'
/**
 * Spec 015 stage 3 T033–T036: the editor plays the editing copy in pieces.
 *
 * - The original plays wherever no piece is ready; a piece is switched to when it is ready (the pieces
 *   near the playhead are asked for first). The main <video>'s times stay the original's throughout
 *   (copySource.ts), so captions, cuts and everything else stay in sync across a switch.
 * - T034: paused on a piece, a hidden original <video> is parked on the playhead and, once it has
 *   seeked, the preview draws its exact frame (never before 'seeked': never a black or wrong frame).
 * - T035: a device copy in OPFS (deviceCopy.ts) is used before the server is asked.
 * - T036: a connection below 6 Mbit/s asks for 720 pieces.
 *
 * Switch: NEXT_PUBLIC_COPY_MODE=range (and the server's COPY_MODE=range). Unset / full → this hook does
 * nothing at all: no request, no listener, the player as today.
 */
import { useEffect, useRef, type RefObject } from 'react'
import { usePlayerStore } from '@/modules/player/store'
import type { DeviceProbe } from '@/modules/device/types'
import {
  clipCopyRange, copyMode, decideSource, missingPieces, nextAsk, piecesForRange, pieceKey, wantedHeight,
  type CopyMode, type Piece, type Source,
} from './copyPieces'
import { installOffset, offsetOf, removeOffset, setExactFrame, setNativeTime, stillShowable } from './copySource'
import { deviceCopyAllowed, deviceCopyStore, makeDeviceCopy } from './deviceCopy'

const POLL_MS = 4_000
const POLL_FOR_MS = 15 * 60_000
const CHECK_MS = 120

export function copyModeInBrowser(): CopyMode {
  return copyMode(process.env.NEXT_PUBLIC_COPY_MODE)
}

/** The hook works only in range mode, for a video whose length is known */
export function copyPiecesActive(mode: CopyMode, videoId: string | null | undefined, durationMs: number): boolean {
  return mode === 'range' && !!videoId && durationMs > 0
}

function connectionMbps(): number | null {
  const c = (typeof navigator !== 'undefined' ? (navigator as unknown as { connection?: { downlink?: number } }).connection : undefined)
  return typeof c?.downlink === 'number' ? c.downlink : null
}

export function useCopyPieces(o: {
  videoRef: RefObject<HTMLVideoElement | null>
  videoId: string | null | undefined
  clipStartMs: number
  clipEndMs: number
  /** The original's length */
  durationMs: number
  /** This device's probe (src/modules/device), when known: strong devices make copies themselves */
  probe?: Pick<DeviceProbe, 'tasks'> | null
}): { mode: CopyMode } {
  const mode = copyModeInBrowser()
  const on = copyPiecesActive(mode, o.videoId, o.durationMs)
  const args = useRef(o)
  args.current = o

  useEffect(() => {
    if (!on) return
    const el = args.current.videoRef.current
    const videoId = args.current.videoId!
    const durationMs = args.current.durationMs
    if (!el) return
    const height = wantedHeight(connectionMbps())
    let pieces: Piece[] = []
    let current: Source = { kind: 'original' }
    const asked: Array<{ from_ms: number; to_ms: number }> = []
    const localUrls = new Map<string, string>()
    let stopped = false
    let serverOff = false
    let pollTimer: ReturnType<typeof setTimeout> | null = null
    let pollUntil = Date.now() + POLL_FOR_MS
    const store = deviceCopyStore()
    const deviceOn = deviceCopyAllowed(args.current.probe, process.env.NEXT_PUBLIC_DEVICE_TASKS, videoId)

    // ── The piece list ──
    const merge = (incoming: Piece[]) => {
      const byKey = new Map(pieces.map(p => [pieceKey(p), p]))
      for (const p of incoming) {
        const k = pieceKey(p)
        if (localUrls.has(k)) continue   // (the device's own copy wins)
        byKey.set(k, p)
      }
      pieces = [...byKey.values()]
    }
    const api = `/api/videos/${videoId}/copy-pieces`
    const refresh = async (r: { from_ms: number; to_ms: number }, ask: boolean) => {
      if (stopped || serverOff) return
      try {
        const res = await fetch(`${api}?from_ms=${r.from_ms}&to_ms=${r.to_ms}`)
        if (!res.ok) return
        const body = await res.json() as { pieces?: Piece[]; mode?: string }
        if (stopped) return
        if (body.mode !== 'range') { serverOff = true; return }
        merge(body.pieces ?? [])
        const grid = piecesForRange(r.from_ms, r.to_ms, durationMs).filter(p => !localUrls.has(pieceKey({ ...p, height })))
        if (ask && missingPieces(grid, pieces, height, el.currentTime * 1000).length) {
          await fetch(api, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...r, height, at_ms: Math.round(el.currentTime * 1000) }),
          }).catch(() => {})
          pollUntil = Date.now() + POLL_FOR_MS
        }
      } catch { /* (offline: the original keeps playing) */ }
      evaluate()
    }
    const pending = () => pieces.some(p => p.status === 'queued' || p.status === 'making')
    const poll = () => {
      pollTimer = null
      if (stopped || serverOff || Date.now() > pollUntil) return
      Promise.all(asked.map(r => refresh(r, false))).finally(() => {
        if (!stopped && (pending() || pieces.length === 0)) pollTimer = setTimeout(poll, POLL_MS)
      })
    }
    const ask = async (r: { from_ms: number; to_ms: number }) => {
      asked.push(r)
      if (deviceOn) {
        for (const p of piecesForRange(r.from_ms, r.to_ms, durationMs)) {
          const k = pieceKey({ ...p, height })
          if (localUrls.has(k)) continue
          const blob = await store.get(videoId, p.start_ms, p.end_ms, height)
            ?? await makeDeviceCopy(el.dataset.copyOriginal || el.currentSrc, p.start_ms, p.end_ms, height)
          if (!blob || stopped) continue
          await store.put(videoId, p.start_ms, p.end_ms, height, blob)
          const url = URL.createObjectURL(blob)
          localUrls.set(k, url)
          pieces = [...pieces.filter(q => pieceKey(q) !== k), { ...p, height, status: 'ready', url }]
        }
      }
      await refresh(r, true)
      if (!pollTimer) pollTimer = setTimeout(poll, POLL_MS)
    }

    // ── Switching the player's source ──
    const original = () => el.dataset.copyOriginal || el.currentSrc || el.src
    let ourSrc: string | null = null
    let swapGen = 0
    const swap = (next: Source, atS: number, playAfter = false) => {
      if (!el.dataset.copyOriginal) el.dataset.copyOriginal = el.currentSrc || el.src
      const wasPlaying = playAfter || !el.paused
      setExactFrame(el, null)
      installOffset(el, {
        offsetS: next.kind === 'piece' ? next.start_ms / 1000 : 0,
        endS: next.kind === 'piece' ? next.end_ms / 1000 : Infinity,
        durationS: durationMs / 1000,
        pendingS: atS,
        onOutside: s => {
          const to = decideSource(pieces, s * 1000, height, current, { playing: false, durationMs }) ?? { kind: 'original' as const }
          swap(to, s)
        },
      })
      current = next
      ourSrc = next.kind === 'piece' ? next.url : original()
      const gen = ++swapGen
      // (capture, and the others not told: useSync's own 'loaded' handler would jump to the clip start; the
      // file's size is the same shape. A browser that runs them first anyway: their seek is ignored, copySource.ts)
      el.addEventListener('loadedmetadata', e => {
        if (stopped || gen !== swapGen) return   // (a later swap took over)
        e.stopImmediatePropagation()
        const st = offsetOf(el)
        const want = st?.pendingS ?? atS
        if (st) st.pendingS = null
        if (next.kind === 'original') { removeOffset(el); el.currentTime = want }
        else if (want >= next.start_ms / 1000 && want < next.end_ms / 1000) setNativeTime(el, want - next.start_ms / 1000)
        else el.currentTime = want   // (moved elsewhere while loading: onOutside chooses again)
        if (wasPlaying) el.play().catch(() => {})
      }, { once: true, capture: true })
      el.src = ourSrc
    }
    const evaluate = () => {
      if (stopped || offsetOf(el)?.pendingS != null) return
      // (the original not loaded yet: its time isn't the clip's yet — useSync moves it there on load)
      if (current.kind === 'original' && el.readyState < 1) return
      const atMs = el.currentTime * 1000
      const next = decideSource(pieces, atMs, height, current, { playing: !el.paused, durationMs })
      if (next) swap(next, atMs / 1000)
      // (somewhere nothing was asked for yet: an edge dragged past ± 30 s, a jump)
      const more = nextAsk(asked, atMs, durationMs)
      if (more && !serverOff) void ask(more)
    }
    // Someone else set the player's link (the page's own): back to plain original playing
    const onLoadStart = () => {
      if (!ourSrc || el.currentSrc === ourSrc || el.src === ourSrc) return
      removeOffset(el); setExactFrame(el, null)
      current = { kind: 'original' }; ourSrc = null; delete el.dataset.copyOriginal
    }
    // A piece that won't load (its link expired, a bad file): dropped, the original plays from the same moment
    const onError = () => {
      if (!ourSrc) return
      const at = offsetOf(el)?.pendingS ?? el.currentTime
      if (current.kind === 'piece') {
        const bad = current.url
        pieces = pieces.filter(p => p.url !== bad)
        swap({ kind: 'original' }, at, usePlayerStore.getState().playing)
      } else {
        // (the original itself failed on our reload: stop meddling, leave it as the browser has it)
        removeOffset(el); stopped = true
      }
    }
    // Safety net: a piece's file ran out before the switch (a sleeping tab): carry on into the next part
    const onEnded = (e: Event) => {
      if (current.kind !== 'piece' || current.end_ms >= durationMs) return
      e.stopImmediatePropagation()
      const endS = current.end_ms / 1000
      const next = decideSource(pieces, current.end_ms, height, current, { playing: false, durationMs }) ?? { kind: 'original' as const }
      swap(next, endS, true)
    }

    // ── T034: the exact frame when paused ──
    let still: HTMLVideoElement | null = null
    const parkStill = () => {
      setExactFrame(el, null)
      if (current.kind !== 'piece' || !el.paused || el.seeking || usePlayerStore.getState().scrubbing) return
      if (!still) {
        still = document.createElement('video')
        still.muted = true; still.playsInline = true; still.preload = 'auto'
        still.crossOrigin = el.crossOrigin ?? 'anonymous'
        still.src = original()
        still.addEventListener('seeked', showStill)
      }
      const at = el.currentTime
      if (Math.abs(still.currentTime - at) < 0.0005 && !still.seeking) showStill()
      else still.currentTime = at
    }
    const showStill = () => {
      if (!still) return
      const ok = stillShowable({
        paused: el.paused, seeking: el.seeking, scrubbing: usePlayerStore.getState().scrubbing, onPiece: current.kind === 'piece',
        mainS: el.currentTime, stillS: still.currentTime, stillSeeking: still.seeking, stillReady: still.readyState >= 2,
      })
      setExactFrame(el, ok ? still : null)
    }
    const hideStill = () => setExactFrame(el, null)
    const unsubScrub = usePlayerStore.subscribe((s, prev) => { if (s.scrubbing !== prev.scrubbing) (s.scrubbing ? hideStill : parkStill)() })

    const onPause = () => { evaluate(); parkStill() }
    const onSeeked = () => { evaluate(); parkStill() }
    el.addEventListener('ended', onEnded, { capture: true })
    el.addEventListener('loadstart', onLoadStart)
    el.addEventListener('error', onError)
    el.addEventListener('play', hideStill)
    el.addEventListener('play', evaluate)
    el.addEventListener('seeking', hideStill)
    el.addEventListener('pause', onPause)
    el.addEventListener('seeked', onSeeked)
    const check = setInterval(() => { if (!el.paused) evaluate() }, CHECK_MS)

    void ask(clipCopyRange(args.current.clipStartMs, args.current.clipEndMs, durationMs))

    return () => {
      stopped = true
      clearInterval(check)
      if (pollTimer) clearTimeout(pollTimer)
      unsubScrub()
      el.removeEventListener('ended', onEnded, { capture: true })
      el.removeEventListener('loadstart', onLoadStart)
      el.removeEventListener('error', onError)
      el.removeEventListener('play', hideStill)
      el.removeEventListener('play', evaluate)
      el.removeEventListener('seeking', hideStill)
      el.removeEventListener('pause', onPause)
      el.removeEventListener('seeked', onSeeked)
      setExactFrame(el, null)
      if (still) { still.removeEventListener('seeked', showStill); still.removeAttribute('src'); still.load() }
      // (back to the original as it was, at the same moment)
      if (current.kind === 'piece') {
        const at = el.currentTime
        removeOffset(el)
        el.src = original()
        el.addEventListener('loadedmetadata', () => { el.currentTime = at }, { once: true })
      } else removeOffset(el)
      delete el.dataset.copyOriginal
      for (const u of localUrls.values()) URL.revokeObjectURL(u)
    }
  }, [on]) // eslint-disable-line react-hooks/exhaustive-deps

  return { mode }
}
