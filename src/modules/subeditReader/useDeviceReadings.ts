'use client'
/**
 * Make my clips read on this device (Job 2, stage 9): while Make my clips runs and the page is open, the clips it
 * asks to be read (GET /api/videos/<video>/device-readings) are read here one after another and sent back
 * (POST /api/device-readings/<id>). A device that can't read leaves them: the worker keeps the Rulebook's framing.
 * Only with the device reader switched on (NEXT_PUBLIC_SUBEDIT_READER=device).
 */
import { useEffect, useRef, useState } from 'react'
import { cantRead } from './probe'
import { readOnDevice, type ReaderSetup } from './client'

const ON = process.env.NEXT_PUBLIC_SUBEDIT_READER === 'device'
const POLL_MS = 3000

export interface DeviceReadingState { reading: boolean; done: number; fraction: number }

async function post(id: string, body: unknown): Promise<Response> {
  const text = JSON.stringify(body)
  if (typeof CompressionStream !== 'undefined' && text.length > 50_000) {
    const gz = await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()
    return fetch(`/api/device-readings/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' }, body: gz })
  }
  return fetch(`/api/device-readings/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: text })
}

export function useDeviceReadings(videoId: string, running: boolean): DeviceReadingState {
  const [state, setState] = useState<DeviceReadingState>({ reading: false, done: 0, fraction: 0 })
  const busy = useRef(false)
  useEffect(() => {
    if (!ON || !running) return
    let stopped = false
    const stop = new AbortController()
    let setup: ReaderSetup | null = null
    let able: boolean | null = null
    const tick = async () => {
      if (busy.current || stopped) return
      busy.current = true
      try {
        const r = await fetch(`/api/videos/${videoId}/device-readings`, { cache: 'no-store' })
        if (!r.ok) return
        const { waiting } = await r.json() as { waiting: Array<{ id: string; startMs: number; endMs: number; video: { url: string; size: number } }> }
        if (!waiting.length) return
        able ??= (await cantRead('avc1.640028', 1920, 1080)) === null
        if (!able) return                                   // (the worker waits a little, then keeps the Rulebook's framing)
        setup ??= await fetch('/api/subedit/reader', { cache: 'no-store' }).then(x => (x.ok ? x.json() as Promise<ReaderSetup> : null)).catch(() => null)
        if (!setup) return
        for (const w of waiting) {
          if (stopped) break
          setState(s => ({ ...s, reading: true, fraction: 0 }))
          let last = 0
          try {
            const { cast } = await readOnDevice(setup, { url: w.video.url, size: w.video.size }, w.startMs, w.endMs, p => {
              const f = p.stage === 'reading' ? p.fraction : 0
              setState(s => ({ ...s, fraction: f }))
              // (tells the worker the page is still reading it)
              if (Date.now() - last > POLL_MS) { last = Date.now(); void post(w.id, { progress: f }).catch(() => {}) }
            }, stop.signal)
            await post(w.id, { cast })
            setState(s => ({ ...s, done: s.done + 1, fraction: 1 }))
          } catch (e) {
            if (!stopped) await post(w.id, { failed: e instanceof Error ? e.message : 'failed' }).catch(() => {})
          }
        }
      } catch { /* offline for a moment: the next look */ } finally {
        busy.current = false
        if (!stopped) setState(s => ({ ...s, reading: false }))
      }
    }
    void tick()
    const id = setInterval(() => { void tick() }, POLL_MS)
    return () => { stopped = true; stop.abort(); clearInterval(id) }
  }, [videoId, running])
  return state
}
