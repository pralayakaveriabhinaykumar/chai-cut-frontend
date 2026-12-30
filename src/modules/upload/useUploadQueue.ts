'use client'

import { useEffect, useRef, useState } from 'react'
import { EMPTY, add, current, drop, failed, finished, next, putIn, retryAll, whole, type Queue } from './uploadQueue'
import type { useVideoUpload } from './useVideoUpload'

/** Up to 60 clips through the one uploader (uploadQueue.ts has the rules). `finished` is told of each video as it is in, `cancel` stops only the one going up */
export function useUploadQueue(upload: Pick<ReturnType<typeof useVideoUpload>, 'state' | 'start' | 'retry' | 'cancel' | 'priceAsk' | 'confirmPrice'>) {
  const [q, setQ] = useState<Queue<File>>(EMPTY)
  const ref = useRef<Queue<File>>(EMPTY), place = useRef(new Map<string, number>())
  const up = useRef(upload)
  up.current = upload
  /** OK for all of them: the price of each is not asked again in this round */
  const allPaid = useRef(false)
  const set = (v: Queue<File>) => { ref.current = v; setQ(v) }
  const step = () => {
    const x = next(ref.current)
    set(x.q)
    if (x.item) { const f = x.item.file; setTimeout(() => { if (current(ref.current)?.file === f) up.current.start(f) }, 50) } else if (!x.q.items.length) allPaid.current = false
  }
  const { phase, error, canRetry } = upload.state
  useEffect(() => {
    if (phase !== 'failed' || !current(ref.current)) return
    const x = failed(ref.current, error ?? 'It was refused.', canRetry)
    set(x.q)
    if (!x.goOn) { step(); return }
    const t = setTimeout(() => up.current.retry(), 3000)
    return () => clearTimeout(t)
  }, [phase]) // eslint-disable-line react-hooks/exhaustive-deps
  const asked = !!upload.priceAsk
  useEffect(() => { if (asked && allPaid.current) up.current.confirmPrice() }, [asked])
  return {
    ...whole(q, upload.state.loaded, upload.state.bytesPerSec), q,
    open: q.items.length,
    add: (files: File[]) => { set(add(ref.current, files)); if (!current(ref.current)) step() },
    /** → the ids with this one where it belongs */
    done: (videoId: string): ((ids: string[]) => string[]) => {
      const x = finished(ref.current)
      set(x.q)
      if (x.n !== null) place.current.set(videoId, x.n)
      step()
      return ids => putIn(ids, place.current, videoId, x.n ?? Infinity)
    },
    /** Only the one going up is left out */
    skip: () => { const it = current(ref.current); up.current.cancel(); if (it) set(drop(ref.current, i => i === it)); step() },
    /** All that is not up yet is left out */
    stop: () => { up.current.cancel(); allPaid.current = false; set(drop(ref.current, () => true)) },
    retry: () => { set(retryAll(ref.current)); step() },
    dropFailed: () => { if (up.current.state.phase === 'failed') up.current.cancel(); set(drop(ref.current, i => i.state === 'failed')) },
    payAll: () => { allPaid.current = true; up.current.confirmPrice() },
  }
}
