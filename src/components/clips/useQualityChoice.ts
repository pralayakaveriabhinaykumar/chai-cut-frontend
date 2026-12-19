'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import type { ConfirmOptions } from '@/components/editor/ConfirmDialog'
import type { PictureBox } from '@/modules/editor/pictureBox'
import { qualityQuestion, qualityQuestionWords, readVideoSize, type VideoSize } from '@/lib/clipQuality'

/**
 * A low-quality video: its owner decides how its clips are cut (lib/clipQuality.ts; user, 2026-12-19). Too
 * small for sharp Splits and Trios (480p and below; 720p / 900p: Trios), it is asked before the first Make my
 * clips — keep it sharp (Vertical and Blur fill there) or make them anyway, softer — and the answer is kept on
 * the video (videos.splits_anyway). The size: as the worker kept it, else read here from the original.
 */
export function useQualityChoice({ videoId, keptSize, sizeUrl, picture, kept, confirm }: {
  videoId: string
  /** The size the worker kept (videos.width / height), if any */
  keptSize: VideoSize | null
  /** No size kept: the original, signed, to read it from */
  sizeUrl: string | null
  /** The picture inside its black bars, once found */
  picture: Partial<PictureBox> | null
  /** The kept answer (null: not asked) */
  kept: boolean | null
  /** The page's dialog (components/editor/ConfirmDialog useConfirm) */
  confirm: (options: ConfirmOptions, onConfirm: (checked: boolean) => void) => void
}) {
  const [measured, setMeasured] = useState<VideoSize | null>(null)
  const haveKept = !!keptSize
  useEffect(() => {
    if (haveKept || !sizeUrl) return
    let live = true
    void readVideoSize(sizeUrl).then(s => { if (live) setMeasured(s) })
    return () => { live = false }
  }, [sizeUrl, haveKept])
  const kw = keptSize?.width, kh = keptSize?.height
  const quality = useMemo(() => qualityQuestion(kw && kh ? { width: kw, height: kh } : measured, picture), [kw, kh, measured, picture])
  const [splitsAnyway, setSplitsAnyway] = useState<boolean | null>(kept)
  // (read when a run starts, which a price question may start again before the state has settled)
  const answerRef = useRef(kept)

  /** Keep the answer (true: Split and Trio anyway); `save`: on the video now (Change) — a run sends it itself */
  function keep(answer: boolean, save: boolean) {
    answerRef.current = answer
    setSplitsAnyway(answer)
    if (save) {
      void fetch(`/api/videos/${videoId}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ splits_anyway: answer }),
      }).catch(() => {})
    }
  }
  /** The question (true: anyway, false: keep it sharp); closed without an answer (Esc, a click outside): null */
  function ask(): Promise<boolean | null> {
    if (!quality) return Promise.resolve(null)
    const w = qualityQuestionWords(quality)
    return new Promise(resolve => {
      let answered = false
      confirm({
        title: w.title, body: w.body, confirmLabel: w.sharp, cancelLabel: w.anyway, cancelIsAction: true, tone: 'warning',
        onCancel: () => { answered = true; resolve(true) },
        onDone: () => { if (!answered) resolve(null) },
      }, () => { answered = true; resolve(false) })
    })
  }
  return {
    quality,
    splitsAnyway,
    /** Before a run: asked when it hasn't been (false: closed — the run doesn't start) */
    async ready(): Promise<boolean> {
      if (!quality || answerRef.current !== null) return true
      const answer = await ask()
      if (answer === null) return false
      keep(answer, false)
      return true
    },
    /** "Change": asked again, the answer kept on the video at once */
    async change() {
      const answer = await ask()
      if (answer !== null) keep(answer, true)
    },
    /** What a run sends: the answer, and a size read here when the worker hasn't kept one */
    runFields(): { splits_anyway?: boolean; source_size?: VideoSize } {
      return {
        ...(quality && answerRef.current !== null ? { splits_anyway: answerRef.current } : {}),
        ...(measured && !haveKept ? { source_size: measured } : {}),
      }
    },
  }
}
