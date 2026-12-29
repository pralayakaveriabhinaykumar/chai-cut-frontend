'use client'

import { useState } from 'react'
import { exportGate } from './earlySource'
import { useLocalUpload, whenUploaded } from '@/modules/upload/localFiles'

/**
 * Spec 015 stage 3 (T052): Export while the video is still uploading. `upload` is given only with
 * CLIPS_BEFORE_UPLOAD on (undefined: Export works exactly as today). In the uploading tab a press is
 * held and the export starts by itself when the upload is in; the button says "Uploading 64 %…".
 * Elsewhere the button is locked with the reason until the file is in.
 */
export function useEarlyExport(upload: { storageKey: string | null; fileIn: boolean } | undefined) {
  const local = useLocalUpload(upload?.storageKey)
  const [queued, setQueued] = useState<string[]>([])
  const gate = exportGate({ on: !!upload, fileIn: upload?.fileIn ?? true, local })
  return {
    /** Holds the export of `id` when it must wait (true: held or locked, don't export now). `run` must not ask again */
    hold(id: string, run: () => void): boolean {
      if (gate.state === 'open') return false
      if (gate.state === 'wait-here' && !queued.includes(id)) {
        setQueued(q => [...q, id])
        whenUploaded(upload?.storageKey, () => { setQueued(q => q.filter(x => x !== id)); run() })
      }
      return true
    },
    /** The button's words while it waits (null: as today) */
    label(id: string): string | null {
      if (gate.state === 'open') return null
      return gate.state === 'wait-here' && queued.includes(id) ? `${gate.label} · exports when done` : gate.label
    },
    /** Another tab or device is uploading: Export can't do anything from here yet */
    locked: gate.state === 'wait-elsewhere',
  }
}
