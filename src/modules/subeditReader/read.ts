/**
 * Sub-edit's reader on the device (Job 2), stage 6: reading a stretch of the editing copy into a cast, step for
 * step as the server reader does it (backend src/python/subedit_reader/read.py SceneReader.read). The parts are
 * the ported modules beside this file; the models come in through `Models` (onnxruntime-web and MediaPipe for the
 * web in the browser). Runs inside a Web Worker; nothing here touches the page.
 *
 * Differences from the server, all measured in the lab: the sound starts exactly at the stretch's start (FFmpeg's
 * seek sometimes lands up to 15 ms late), and the work is done one step after another (the server runs some
 * models side by side on threads: the same results, in a different time).
 */
import { BarFinder, CutFinder3, regionHistograms, share, thumb } from './cuts'
import { audioPcm, gridFrames, type Movie, type Source, videoFrames } from './decode'
import { calibrate, FaceFinder, FaceIdentity as SFaceIdentity, brighten, type Runner } from './faces'
import { GpuPicture } from './gpu'
import { hlgToSdr } from './hdr'
import { readMarks, type Landmarker } from './landmarks'
import { renderSize, toBgr, type Yuv420 } from './picture'
import { Attention, Bodies, focus, hearCrowd, meanOver, type SoundClassifier } from './scene'
import { readerSound } from './sound'
import { loudness } from './soundFeatures'
import { readTalk, TalkNet } from './talk'
import { TextReader, worthReading } from './text'
import { Tracker, type Box, type Face, type Pixels, type Thumb } from './tracker'
import { STEP as VOICE_STEP, voices as voicesOf, VoiceID } from './voice'

/** The port's own version (the server reader's READER this follows) */
export const READER = 7
export const GROUPS = ['frames', 'sound-loudness', 'cuts', 'bars', 'faces', 'sharpness', 'tracking', 'identity', 'mouth', 'eyes', 'smile', 'head-turn',
  'talking-lips', 'voices', 'bodies', 'arms-hands', 'crowd', 'text', 'attention']
const MARKS_MIN_H = 0.05

export interface Models {
  yunet: Runner
  sface: Runner
  landmarker: Landmarker
  talkLips: Runner
  talkSound: Runner
  talkMatch: Runner
  wespeaker: Runner
  yolox: Runner
  rtmo: Runner
  unisal: (size: [number, number]) => Promise<Runner>
  ocrDet: Runner
  ocrRec: Runner
  ocrChars: string[]
  yamnet: SoundClassifier
}

export interface ReadResult { cast: any; thumbs: Map<number, Thumb> }

/** The parts of a reading that can run beside the main pass (in helper workers: reader.worker.ts), each a pure
 * function of its input, so where it runs changes nothing in the reading */
export interface Helpers {
  bodies(p: Pixels): Promise<Box[]>
  attention(p: Pixels): Promise<{ sal: Float64Array; w: number; h: number }>
  poses(p: Pixels): Promise<number[][]>
  text(p: Pixels): Promise<[number[][], string[]]>
  prints(samples: Float32Array, loud: Float64Array): Promise<Array<Float32Array | null>>
  crowd(samples: Float32Array, startMs: number): Promise<number[][] | null>
  /** The lips part of LR-ASD (its 48-picture chunks shared out among helpers); none: this worker's own */
  lips?: Runner
  /** A frame's faces with their face points (before calibrate): FaceFinder.detect then readMarks, as below */
  faces?(p: Pixels, onGrid: boolean): Promise<Face[]>
}

/** A frame's faces and their points (FaceFinder.detect, then MediaPipe's points on faces big enough): read.py's order */
export async function facesWithMarks(finder: FaceFinder, landmarker: Landmarker, frame: Pixels, onGrid: boolean): Promise<Face[]> {
  const faces = await finder.detect(frame, onGrid)
  let lit: Pixels | null = null
  for (const f of faces) {
    // measured on YuNet's own (taller) box, as when the rule was set
    if ((f.marks ? f.marks[3] / frame.height : f.box[3]) >= MARKS_MIN_H) {
      if (f.bright && !lit) lit = brighten(frame)
      await readMarks(landmarker, f.bright ? lit! : frame, f)
    }
  }
  return faces
}

/** The helpers run here, one after another (the reader without helper workers) */
export function localHelpers(m: Models): Helpers {
  const body = new Bodies(m.yolox, m.rtmo), att = new Attention(m.unisal), txt = new TextReader(m.ocrDet, m.ocrRec, m.ocrChars)
  const finder = new FaceFinder(m.yunet)
  return {
    faces: (p, g) => facesWithMarks(finder, m.landmarker, p, g),
    bodies: p => body.bodies(p), attention: p => att.map(p), poses: p => body.poses(p), text: p => txt.read(p),
    prints: (x, l) => new VoiceID(m.wespeaker, 'feats').prints(x, l), crowd: async (x, t) => hearCrowd(m.yamnet, x, t),
  }
}

/** Frames waiting for the pose or text helper at most (each holds a frame's picture: ~1.5 MB) — read.py POSE_QUEUE */
const QUEUE = 6

const rnd = (v: number, k: number) => { const s = 10 ** k; return (v >= 0 ? Math.floor(v * s + 0.5) : -Math.floor(-v * s + 0.5)) / s }

export async function read(movie: Movie, src: Source, startMs: number, endMs: number, m: Models,
  opts: { fps?: number; progress?: (f: number) => void; signal?: AbortSignal; helpers?: Helpers } = {}): Promise<ReadResult> {
  const help = opts.helpers ?? localHelpers(m)
  const t0 = performance.now()
  const fps = Math.max(4, Math.min(30, opts.fps ?? 12))
  const start = Math.max(0, startMs)
  const end = endMs > start ? Math.min(endMs, movie.durationMs) : movie.durationMs
  const say = opts.progress ?? (() => {})
  const stop = () => { if (opts.signal?.aborted) throw new DOMException('stopped', 'AbortError') }
  // Each frame's picture on the graphics chip when there is one (lab: same as the JavaScript within 1–4 levels of
  // 255, 3–13× quicker); else in JavaScript
  const gpu = GpuPicture.create()
  const hlg = movie.transfer === 'hlg'
  const bgrOf = (y: Yuv420, w: number, h: number) => (gpu ? gpu.toBgr(y, w, h, hlg) : toBgr(hlg ? hlgToSdr(y) : y, w, h))
  const toPixels = (y: Yuv420, w: number, h: number): Pixels => ({ data: bgrOf(y, w, h), width: w, height: h })

  // The sound first: knowing when someone talks tells the picture reading where to look closer
  const s0 = performance.now()
  const pcm = await audioPcm(movie, src, start, end)
  const samples = pcm ? readerSound(pcm.channels, pcm.rate) : null
  const voice20 = samples ? loudness(samples) : new Float64Array(0)
  // The crowd heard and the voice prints: sound alone, beside the picture reading (wanted only at the end)
  const v0 = performance.now()
  let voiceMs = 0
  const crowdP = samples ? help.crowd(samples, start) : Promise.resolve(null)
  const printsP = samples ? help.prints(samples, voice20).finally(() => { voiceMs = performance.now() - v0 }) : Promise.resolve(null)
  const soundMs = performance.now() - s0

  const voiceAt = (t: number) => {
    if (!voice20.length) return 0
    const i = Math.trunc((t - start) / 20)
    return voice20[Math.max(0, Math.min(voice20.length - 1, i))]
  }

  const decodeFps = Math.max(fps, Math.min(60, movie.fps > 1 ? movie.fps : 30))
  const denseFps = Math.min(decodeFps, 25)
  const [W, H] = renderSize(movie.width, movie.height)

  const tracker = new Tracker(fps, new SFaceIdentity(m.sface))
  const finder = new FaceFinder(m.yunet)
  const poseEvery = Math.max(1, Math.floor(fps / 4 + 0.5))
  const poses = new Map<number, Promise<number[][]>>()
  const texts = new Map<number, Promise<[number[][], string[]]>>()
  // (at most QUEUE frames waiting for them: else the main pass waits for the oldest)
  const pending: Array<Promise<unknown>> = []
  let queueMs = 0, stepMs = 0, decodeMs = 0, histMs = 0
  const queue = async (p: Promise<unknown>) => {
    pending.push(p)
    const q0 = performance.now()
    while (pending.length > QUEUE) await pending.shift()
    queueMs += performance.now() - q0
  }
  let lastText = -1e9
  const focusAt = new Map<number, number[]>()
  const attentionEvery = Math.max(1, Math.trunc(fps / 4))
  let recent: Array<[number, Float32Array, number]> = []
  const bars = new BarFinder()
  const recentDiffs: number[] = []
  const cuts: number[] = []
  const oldCuts: number[] = []
  const cutFinder = new CutFinder3(1000 / decodeFps)
  const takeCuts = () => {
    for (const c of cutFinder.fresh) { cuts.push(c); tracker.cutBack(c, oldCuts.find(o => o > c) ?? null) }
    cutFinder.fresh = []
  }

  const gridTimes: number[] = []
  const bodyCounts: number[] = []
  let nextGrid = start, lastVision = -1e9, closeUntil = -1e9, decoded = 0, readings = 0
  let visionMs = 0, marksMs = 0, bodyMs = 0, poseMs = 0, textMs = 0, attentionMs = 0, convertMs = 0
  const total = Math.max(1, end - start)
  const step = 1000 / fps, denseStep = 1000 / denseFps, frameStep = 1000 / decodeFps

  // One frame read ahead: while a frame's face points and tracking run here, the next grid frame's bodies and where
  // the eye goes are already being read by the helpers (pure: they change nothing here; the cut check and tracking
  // still go frame by frame, in order)
  type Ahead = { t: number; frame: Pixels; spec?: { faces: Promise<Face[]> | null; bodies: Promise<Box[]>; sal: Promise<{ sal: Float64Array; w: number; h: number } | null> } }
  const timed = async <T>(fn: () => Promise<T>, add: (ms: number) => void): Promise<T> => { const t1 = performance.now(); try { return await fn() } finally { add(performance.now() - t1) } }
  const helped = (frame: Pixels, wantSal: boolean, onGrid: boolean) => ({
    // (faces and their points in a helper when there is one; else here, in order, below)
    faces: help.faces ? timed(() => help.faces!(frame, onGrid), ms => { visionMs += ms }) : null,
    bodies: timed(() => help.bodies(frame), ms => { bodyMs += ms }),
    sal: wantSal ? timed(() => help.attention(frame), ms => { attentionMs += ms }) : Promise.resolve(null),
  })
  const it = gridFrames(videoFrames(movie, src, start, end, opts.signal), start, end, decodeFps)[Symbol.asyncIterator]()
  const pull = async (): Promise<Ahead | null> => {
    const d0 = performance.now()
    const r = await it.next()
    decodeMs += performance.now() - d0
    if (r.done) return null
    const c0 = performance.now()
    const frame = toPixels(r.value.frame.yuv, W, H)
    convertMs += performance.now() - c0
    return { t: r.value.tMs, frame }
  }
  let ahead: Ahead | null = null
  try {
  for (;;) {
    const item = ahead ?? (await pull())
    ahead = null
    if (!item) break
    stop()
    const t = item.t
    if (t < start - 1 || t > end + 1) continue
    decoded++
    const frame = item.frame

    // A camera cut, on its exact frame: most of the picture changes colour at once, compared with ~80 ms back
    const h0 = performance.now()
    if (decoded % 3 === 1) bars.add(frame.data, W, H)
    const hist = regionHistograms(frame.data, W, H)
    recent.push([t, hist, recent.length ? share(hist, recent[recent.length - 1][1]) : 0])
    while (recent.length && t - recent[0][0] > 85) recent.shift()
    let cutHere = false
    if (recent.length >= 2) {
      const back = recent[0]
      const over = share(hist, back[1])
      const sorted = [...recentDiffs].sort((a, b) => a - b)
      const typical = sorted.length ? sorted[Math.trunc(sorted.length / 2)] : 0
      if (over >= 0.6 && over > typical + 0.35) {
        const rest = recent.slice(1)
        let at = t, jump = 0
        if (rest.length) { let best = rest[0]; for (const r of rest) if (r[2] > best[2]) best = r; at = best[0]; jump = Math.max(...rest.map(r => r[2])) }
        const gap = oldCuts.length ? at - oldCuts[oldCuts.length - 1] : Infinity
        if (gap > 400 || (gap > 200 && over >= 0.75 && jump >= 0.65)) {
          oldCuts.push(at); cuts.push(at); tracker.cut(t); cutFinder.offerOld(at)
          cutHere = true
          recent = [[t, hist, 0]]
        }
      }
      recentDiffs.push(over)
      if (recentDiffs.length > Math.trunc(decodeFps)) recentDiffs.shift()
    }
    if (cutHere) closeUntil = t + 400
    if (cutFinder.wants(t)) { cutFinder.feed(t, thumb(frame.data, W, H)); takeCuts() }
    histMs += performance.now() - h0

    // Faces: on the grid, and on every frame where it matters
    const onGrid = t >= nextGrid - frameStep / 2
    const close = t < closeUntil || tracker.movingFast(t)
    if (!(onGrid || (close && t - lastVision >= denseStep - 1))) continue
    if (onGrid) while (nextGrid <= t + frameStep / 2) nextGrid += step
    // Faces, bodies and (every few grid frames) where the eye goes don't depend on each other: started together, as
    // the server runs them side by side; bodies and the eye already asked for if this frame was read ahead
    // (where the eye goes: counted before this frame joins the grid)
    const wantSal = onGrid && gridTimes.length % attentionEvery === 0
    const own = item.spec ?? helped(frame, wantSal, onGrid)
    // The next frame read ahead now, its helpers started if it's a grid frame (always a reading frame)
    ahead = await pull()
    if (ahead && ahead.t >= start - 1 && ahead.t <= end + 1 && ahead.t >= nextGrid - frameStep / 2) {
      ahead.spec = helped(ahead.frame, (gridTimes.length + (onGrid ? 1 : 0)) % attentionEvery === 0, true)
    }
    const [found, bodies, sal] = await Promise.all([
      own.faces ?? timed(() => facesWithMarks(finder, m.landmarker, frame, onGrid), ms => { visionMs += ms }),
      own.bodies,
      own.sal,
    ])
    let faces = found
    const m0 = performance.now()
    faces = calibrate(faces)
    marksMs += performance.now() - m0
    let salFocus: number[] | null = null
    if (sal) {
      for (const f of faces) f.attention = meanOver(sal, f.box)
      salFocus = focus(sal)
    }
    if (onGrid) {
      gridTimes.push(t)
      bodyCounts.push(bodies.length)
      if (salFocus) focusAt.set(gridTimes.length - 1, salFocus)
      // Arms and hands about 4 times a second, text about once a second: beside the main pass, collected at the end
      if ((gridTimes.length - 1) % poseEvery === 0) {
        const p0 = performance.now()
        const job = help.poses(frame).finally(() => { poseMs += performance.now() - p0 })
        poses.set(gridTimes.length - 1, job)
        await queue(job)
      }
      if (t - lastText >= 999) {
        lastText = t
        if (worthReading(faces)) {
          const x0 = performance.now()
          const job = help.text(frame).finally(() => { textMs += performance.now() - x0 })
          texts.set(gridTimes.length - 1, job)
          await queue(job)
        }
      }
    }
    readings++
    if (tracker.allJumped(t, lastVision, faces) && (oldCuts.length ? t - oldCuts[oldCuts.length - 1] > 400 : true)) {
      oldCuts.push(t); cuts.push(t); tracker.cut(t); cutFinder.offerOld(t)
      closeUntil = t + 400
    }
    const st0 = performance.now()
    await tracker.step(t, faces, bodies, frame)
    stepMs += performance.now() - st0
    lastVision = t
    say(Math.min(0.8, ((t - start) / total) * 0.8))
  }
  } finally {
    // (stopped or failed part-way: the decoder is closed now, not when it's collected)
    await it.return?.(undefined)
  }
  cutFinder.finish()
  takeCuts()
  cuts.sort((a, b) => a - b)
  if (decoded === 0) throw new Error('no frames could be read from the video')
  const readMs = performance.now() - t0

  // Who talks: each face's lips against the sound (a second, sharper look at just the mouths)
  const k0 = performance.now()
  const [gw, gh] = renderSize(movie.width, movie.height, 1920)
  const gray = async function* () {
    let tick = 0
    for await (const g of gridFrames(videoFrames(movie, src, start, end, opts.signal), start, end, 25)) {
      stop()
      // (picture.ts toGrayFull: the BGR picture's BT.601 brightness, as FFmpeg 9 makes the lips' grey frames;
      // made only if a mouth is cut from this frame)
      const yuv = g.frame.yuv
      const data = () => {
        const bgr = bgrOf(yuv, gw, gh)
        const out = new Uint8Array(gw * gh)
        for (let i = 0, j = 0; i < out.length; i++, j += 3) out[i] = Math.round(0.114 * bgr[j] + 0.587 * bgr[j + 1] + 0.299 * bgr[j + 2])
        return out
      }
      yield { tick: tick++, data }
    }
  }
  const pieces = tracker.pieces.map(p => [p.id, p.samples.filter(s => s.kind === 'f').map(s => [s.t, s.box] as [number, Box])] as [number, Array<[number, Box]>])
  const talk = await readTalk(new TalkNet(help.lips ?? m.talkLips, m.talkSound, m.talkMatch), gray(), gw, gh, start, end, samples, pieces, f => say(0.8 + 0.18 * f))
  for (const p of tracker.pieces) p.talk = talk.get(p.id) ?? new Map()
  const talkMs = performance.now() - k0

  // The voice at each grid frame: the loudest moment within half a grid step
  const loudest = (t: number) => {
    let k = 0, best = 0, x = t - step / 2
    while (x <= t + step / 2 + 1e-9) { best = Math.max(best, voiceAt(x)); k++; x = t - step / 2 + 20 * k }
    return best
  }
  const voice = gridTimes.map(loudest)
  const g0 = performance.now()
  const grouped = tracker.people()
  const groupMs = performance.now() - g0
  const prints = await printsP
  const crowd = await crowdP
  const voices = prints && talk.size ? voicesOf(tracker.pieces, grouped.personOf, prints) : []
  const poseRows = new Map<number, number[][]>(), textRows = new Map<number, [number[][], string[]]>()
  for (const [i, p] of poses) poseRows.set(i, await p)
  for (const [i, p] of texts) textRows.set(i, await p)
  say(1)

  const frames: any[] = grouped.frames(gridTimes, start)
  frames.forEach((f, i) => {
    f.n = bodyCounts[i]
    if (poseRows.has(i)) f.hp = poseRows.get(i)
    if (textRows.has(i)) { f.tx = textRows.get(i)![0]; f.ts = textRows.get(i)![1] }
    if (focusAt.has(i)) f.ac = focusAt.get(i)
  })
  const stats = Object.entries(cutFinder.stats).map(([k, v]) => `${k}=${v}`).sort()
  const cast = {
    version: 2,
    reader: { kind: 'device', version: READER, portOf: 'mobileR aead0b7', groups: GROUPS },
    fps, width: movie.width, height: movie.height, startMs: start, endMs: end,
    cuts, picture: bars.picture(), voice, people: grouped.people, frames, voices, voiceStep: VOICE_STEP, crowd,
    timings: { gpu: gpu ? 1 : 0, read: readMs, vision: visionMs, marks: marksMs, sound: soundMs, talk: talkMs, voice: voiceMs, group: groupMs, bodies: bodyMs, pose: poseMs,
      poseReads: poses.size, text: textMs, textReads: texts.size, attention: attentionMs, attentionReads: focusAt.size, convert: convertMs, queueWait: queueMs, step: stepMs, decodeWait: decodeMs, cutsAndHist: histMs,
      total: performance.now() - t0, frames: gridTimes.length, decoded, readings, decodeFps },
    debug: [...grouped.debug, 'cutFinder ' + stats.join(' '), 'oldCuts ' + oldCuts.map(c => Math.trunc(c)).join(',')],
  }
  void rnd
  return { cast, thumbs: grouped.thumbs }
}
