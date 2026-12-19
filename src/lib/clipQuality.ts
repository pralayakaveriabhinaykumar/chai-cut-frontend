import { sharpFormats } from '@/modules/editor/autoFormat'
import { pictureOrWhole, type PictureBox } from '@/modules/editor/pictureBox'

// Before Make my clips, a low-quality video's owner decides how its clips are cut (the user, 2026-12-19:
// "the user should get the access how his clips will cut"). The Rulebook never enlarges a Split or Trio
// view more than MAX_ZOOM (modules/editor/autoFormat.ts sharpFormats): on a video too small for that, those
// places quietly became Blur fill. Now the clip board asks once per video (videos.splits_anyway): keep the
// clips sharp (Vertical and Blur fill there, as before), or make the Splits and Trios anyway, softer
// (the worker's SPLITS_ANYWAY_MAX_ZOOM).

export interface VideoSize { width: number; height: number }

export interface QualityQuestion {
  /** The video's quality as people say it ("480p") */
  label: string
  /** What its picture can't show sharp: Split and Trio (480p and below), or only Trio (720p, 900p) */
  lacks: 'split' | 'trio'
  /** Its picture is smaller than the file: black bars around it */
  bars: boolean
}

/**
 * What to ask about a video before Make my clips; null — nothing to ask: every format is sharp, the size
 * isn't known, or it is portrait or square (always Vertical: the Rulebook frames wide videos only).
 * `picture`: the picture inside its black bars, once the worker has found it.
 */
export function qualityQuestion(size: VideoSize | null | undefined, picture?: Partial<PictureBox> | null): QualityQuestion | null {
  if (!size || !(size.width > 0) || !(size.height > 0) || size.width <= size.height) return null
  const pic = pictureOrWhole(picture ?? null)
  const sharp = sharpFormats(size.width * pic.w, size.height * pic.h)
  if (sharp.split && sharp.trio) return null
  return { label: `${Math.round(size.height)}p`, lacks: sharp.split ? 'trio' : 'split', bars: pic.w < 0.98 || pic.h < 0.98 }
}

/** The question's words (the clip board's dialog) */
export function qualityQuestionWords(q: QualityQuestion) {
  const what = q.bars ? `This video's picture is small (${q.label} with black bars)` : `This video is ${q.label}`
  return q.lacks === 'split'
    ? {
      title: `${what}, which is low quality for split layouts`,
      body: 'To show two or three people one above the other, AI has to zoom in a lot, so those parts would look blurry. '
        + 'Keep it sharp: one person fills the screen, or the whole video sits on a blurred background. Or use split layouts anyway.',
      sharp: 'Keep it sharp',
      anyway: 'Use split layouts anyway',
    }
    : {
      title: `${what}: sharp enough for two people, not for three`,
      body: 'Two people one above the other look fine. Three rows would need a lot of zoom and look blurry. '
        + 'Keep it sharp: three people become two rows or the whole video. Or use the three-row layout anyway.',
      sharp: 'Keep it sharp',
      anyway: 'Use three rows anyway',
    }
}

/** The kept answer in a few words (the line under Make my clips, with Change) */
export function qualityChoiceWords(q: QualityQuestion, splitsAnyway: boolean) {
  return splitsAnyway
    ? `${q.label} video · ${q.lacks === 'split' ? 'split layouts on' : 'three rows on'}, may look blurry`
    : `${q.label} video · kept sharp, ${q.lacks === 'split' ? 'no split layouts' : 'no three rows'}`
}

/**
 * The video's size from its original file, read in the browser (only its first bytes): for a video from
 * before the worker kept sizes. Null when the browser can't open it (some phone formats) or it takes too long.
 */
export function readVideoSize(url: string, timeoutMs = 15000): Promise<VideoSize | null> {
  return new Promise(resolve => {
    if (typeof document === 'undefined' || !url) { resolve(null); return }
    const v = document.createElement('video')
    let done = false
    const finish = (s: VideoSize | null) => {
      if (done) return
      done = true
      clearTimeout(timer)
      v.removeAttribute('src'); v.load()
      resolve(s)
    }
    const timer = setTimeout(() => finish(null), timeoutMs)
    v.preload = 'metadata'
    v.muted = true
    v.onloadedmetadata = () => finish(v.videoWidth && v.videoHeight ? { width: v.videoWidth, height: v.videoHeight } : null)
    v.onerror = () => finish(null)
    v.src = url
  })
}
