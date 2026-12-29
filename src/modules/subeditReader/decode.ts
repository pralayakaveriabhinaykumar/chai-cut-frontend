/**
 * Sub-edit's reader on the device, stage 2: the editing copy's frames and sound in the browser, as the server
 * reader reads them (media.py frames / sound, talk.py gray_frames).
 *
 * The copy (backend proxyArgs: H.264, a keyframe every half second, AAC stereo, index first) is read in byte
 * ranges (a File during the upload, or the copy's signed link), its index by mp4box, its samples decoded by
 * WebCodecs. Frames come out in time order as I420 planes (copyTo), the same numbers FFmpeg decodes (H.264 is
 * exact); frameAt picks them on a steady grid the way FFmpeg's fps filter does; picture.ts / hdr.ts turn them
 * into the reading size. Browser only (WebCodecs); everything it hands on is plain data.
 */
import { createFile, DataStream } from 'mp4box'
import type { Yuv420 } from './picture'

/** Bytes of the copy, by range: a File, or a link that answers Range requests */
export interface Source {
  size: number
  read(start: number, end: number): Promise<Uint8Array>
}

export function blobSource(blob: Blob): Source {
  return { size: blob.size, read: async (s, e) => new Uint8Array(await blob.slice(s, e).arrayBuffer()) }
}

export function urlSource(url: string, size: number, fetchFn: typeof fetch = fetch): Source {
  return {
    size,
    read: async (s, e) => {
      const r = await fetchFn(url, { headers: { Range: `bytes=${s}-${e - 1}` } })
      if (r.status !== 206 && r.status !== 200) throw new Error(`the video could not be read (${r.status})`)
      const b = new Uint8Array(await r.arrayBuffer())
      return r.status === 200 ? b.subarray(s, e) : b
    },
  }
}

/**
 * A source read in large aligned chunks, kept (least recently used first out, up to `maxBytes`): the editing copy
 * interleaves sound and picture, so reading only the samples needed meant hundreds of small requests per pass,
 * each a round trip to storage (a 40 s clip: 246 s for the sound alone from India, 2026-12-29). The sound, the
 * main pass and the lips pass all read the same stretch: one download serves them all.
 */
export function chunkedSource(src: Source, chunk = 4 << 20, maxBytes = 256 << 20): Source {
  const kept = new Map<number, Promise<Uint8Array>>()
  const get = (k: number): Promise<Uint8Array> => {
    let p = kept.get(k)
    if (p) { kept.delete(k); kept.set(k, p); return p }
    p = src.read(k * chunk, Math.min(src.size, (k + 1) * chunk))
    p.catch(() => kept.delete(k))
    kept.set(k, p)
    while (kept.size * chunk > maxBytes) kept.delete(kept.keys().next().value!)
    return p
  }
  return {
    size: src.size,
    read: async (start, end) => {
      const first = Math.floor(start / chunk), last = Math.floor((end - 1) / chunk)
      // (the next chunk asked for ahead: the reading goes forward through the file)
      if (last + 1 < Math.ceil(src.size / chunk)) void get(last + 1).catch(() => {})
      if (first === last) { const c = await get(first); return c.subarray(start - first * chunk, end - first * chunk) }
      const out = new Uint8Array(end - start)
      for (let k = first; k <= last; k++) {
        const c = await get(k)
        const a = Math.max(start, k * chunk), b = Math.min(end, (k + 1) * chunk)
        out.set(c.subarray(a - k * chunk, b - k * chunk), a - start)
      }
      return out
    },
  }
}

export interface Sample { offset: number; size: number; cts: number; dts: number; duration: number; sync: boolean }

export interface Track {
  id: number
  codec: string
  timescale: number
  /** The edit list's start, in the track's timescale: presentation time = cts − this */
  shift: number
  samples: Sample[]
  description: Uint8Array | undefined
}

export interface Movie {
  width: number
  height: number
  /** The video's own rate (media.py probe: avg_frame_rate) */
  fps: number
  durationMs: number
  transfer: 'sdr' | 'hlg' | 'pq'
  matrix: 'bt709' | 'bt601' | 'bt2020'
  video: Track
  audio: (Track & { rate: number; channels: number }) | null
}

/** The copy's index (moov), read from the front (the copy is written index first), else from the back */
export async function openMovie(src: Source): Promise<Movie> {
  const iso = createFile()
  let info: any = null
  iso.onReady = (i: any) => { info = i }
  iso.onError = () => {}
  const feed = async (start: number, end: number) => {
    const b = await src.read(start, Math.min(src.size, end))
    const ab: any = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)
    ab.fileStart = start
    iso.appendBuffer(ab)
  }
  let at = 0
  const step = 1 << 20
  while (!info && at < src.size) {
    await feed(at, at + step)
    at += step
    if (at >= 8 * step && !info) {
      // Not index first: the index is at the end
      await feed(Math.max(0, src.size - 16 * step), src.size)
      break
    }
  }
  if (!info) throw new Error('the video\'s index could not be read')
  const vt = info.tracks.find((t: any) => t.type === 'video')
  if (!vt) throw new Error('no video in the file')
  const at2 = info.tracks.find((t: any) => t.type === 'audio')
  const track = (t: any): Track => {
    const trak = iso.getTrackById(t.id)
    const entry = trak.mdia.minf.stbl.stsd.entries[0]
    const elst = trak.edts?.elst?.entries?.find((e: any) => e.media_time >= 0)
    return {
      id: t.id, codec: t.codec, timescale: t.timescale, shift: elst ? elst.media_time : 0,
      samples: trak.samples.map((s: any) => ({ offset: s.offset, size: s.size, cts: s.cts, dts: s.dts, duration: s.duration, sync: s.is_sync })),
      description: describe(entry),
    }
  }
  const video = track(vt)
  const entry = iso.getTrackById(vt.id).mdia.minf.stbl.stsd.entries[0]
  // (the colour box: mp4box reads it, its types don't list it)
  const colr = (entry as { colr?: { transfer_characteristics?: number; matrix_coefficients?: number } }).colr
  const transfer = colr?.transfer_characteristics === 18 ? 'hlg' : colr?.transfer_characteristics === 16 ? 'pq' : 'sdr'
  const matrix = colr?.matrix_coefficients === 9 ? 'bt2020' : colr?.matrix_coefficients === 5 || colr?.matrix_coefficients === 6 ? 'bt601' : 'bt709'
  const durS = info.duration / info.timescale
  const frames = video.samples.length
  // avg_frame_rate: frames over the track's own length
  const trackS = vt.duration / vt.timescale || durS
  const fps = trackS > 0 ? frames / trackS : 30
  return {
    width: vt.video.width, height: vt.video.height, fps: fps > 1 ? fps : 30, durationMs: durS * 1000, transfer, matrix, video,
    audio: at2 ? { ...track(at2), rate: at2.audio.sample_rate, channels: at2.audio.channel_count } : null,
  }
}

/** The decoder's setup bytes: avcC / hvcC for video, the AudioSpecificConfig for AAC */
function describe(entry: any): Uint8Array | undefined {
  const box = entry.avcC || entry.hvcC
  if (box) {
    const s = new (DataStream as any)(undefined, 0, (DataStream as any).BIG_ENDIAN)
    box.write(s)
    return new Uint8Array(s.buffer, 8)        // (the box's own size and name left out)
  }
  const dsi = entry.esds?.esd?.descs?.[0]?.descs?.[0]?.data
  return dsi ? new Uint8Array(dsi) : undefined
}

const toMs = (t: Track, ticks: number) => ((ticks - t.shift) * 1000) / t.timescale

/** The samples to decode for [startMs, endMs]: from the keyframe at or before the start */
export function samplesFor(t: Track, startMs: number, endMs: number): Sample[] {
  const s = t.samples
  let first = 0
  for (let i = 0; i < s.length; i++) {
    if (s[i].sync && toMs(t, s[i].cts) <= startMs + 0.5) first = i
    if (toMs(t, s[i].dts) > startMs) break
  }
  let last = first
  while (last < s.length - 1 && toMs(t, s[last + 1].dts) <= endMs + 1000) last++
  return s.slice(first, last + 1)
}

/** Read the samples' bytes in runs (the copy stores them in long stretches), at most `chunk` bytes at a time */
async function* bytesOf(src: Source, samples: Sample[], chunk = 8 << 20): AsyncGenerator<{ s: Sample; data: Uint8Array }> {
  let i = 0
  while (i < samples.length) {
    let j = i, end = samples[i].offset + samples[i].size
    while (j + 1 < samples.length && samples[j + 1].offset === end && end - samples[i].offset < chunk) {
      j++
      end = samples[j].offset + samples[j].size
    }
    const run = await src.read(samples[i].offset, end)
    for (let k = i; k <= j; k++) yield { s: samples[k], data: run.subarray(samples[k].offset - samples[i].offset, samples[k].offset - samples[i].offset + samples[k].size) }
    i = j + 1
  }
}

/** A decoder that takes no step for this long has stopped: the reading fails with a reason, never waits forever */
const STUCK_MS = 30_000

/** Every decoded frame of [startMs, endMs] (source ms), in time order, as I420 planes */
export async function* videoFrames(movie: Movie, src: Source, startMs: number, endMs: number, signal?: AbortSignal): AsyncGenerator<{ tMs: number; yuv: Yuv420 }> {
  const t = movie.video
  // Each decoded frame is copied out and closed as soon as it comes. A hardware decoder has only a few picture
  // buffers: frames held open starve it, and its flush then never ends (seen on 1080×1920 copies: the reading
  // stopped at the end of its last pass)
  const out: Array<{ ts: number; tMs: number; yuv: Promise<Yuv420> }> = []
  let failed: unknown = null
  const dec = new VideoDecoder({
    output: frame => {
      const ts = frame.timestamp ?? 0, tMs = ts / 1000
      if (tMs >= startMs - 0.5 && tMs <= endMs + 0.5) {
        const yuv = planes(frame, movie.matrix).finally(() => frame.close())
        yuv.catch(() => {})              // (a failed copy is raised where the frame is taken)
        out.push({ ts, tMs, yuv })
      } else frame.close()
    },
    error: e => { failed = e },
  })
  const take = async (f: (typeof out)[number]) => ({ tMs: f.tMs, yuv: await f.yuv })
  const byTime = (a: { ts: number }, b: { ts: number }) => a.ts - b.ts
  dec.configure({ codec: t.codec, description: t.description, codedWidth: movie.width, codedHeight: movie.height, optimizeForLatency: false } as VideoDecoderConfig)
  try {
    for await (const { s, data } of bytesOf(src, samplesFor(t, startMs, endMs))) {
      if (signal?.aborted) throw new DOMException('stopped', 'AbortError')
      if (failed) throw failed
      dec.decode(new EncodedVideoChunk({ type: s.sync ? 'key' : 'delta', timestamp: Math.round(toMs(t, s.cts) * 1000), duration: Math.round((s.duration * 1e6) / t.timescale), data }))
      // Keep a few frames' worth in flight (each frame held is a few MB)
      const w0 = performance.now()
      while (dec.decodeQueueSize > 8) {
        await new Promise(r => setTimeout(r, 1))
        if (failed) throw failed
        if (performance.now() - w0 > STUCK_MS) throw new Error('the video decoder stopped')
      }
      // Hand frames on in time order once nothing earlier can still come (no B-frames in the copy: -bf 0)
      out.sort(byTime)
      while (out.length > 2) yield await take(out.shift()!)
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([dec.flush(), new Promise((_, no) => { timer = setTimeout(() => no(new Error('the video decoder stopped')), STUCK_MS) })])
      .finally(() => clearTimeout(timer))
    if (failed) throw failed
    out.sort(byTime)
    while (out.length) yield await take(out.shift()!)
  } finally {
    out.length = 0                       // (each closes its own frame once copied)
    if (dec.state !== 'closed') dec.close()
  }
}

/** A VideoFrame's I420 planes. Software decoders give I420; hardware ones NV12 (the two colour planes
 * interleaved), split here: the same numbers either way. */
async function planes(frame: VideoFrame, matrix: Movie['matrix']): Promise<Yuv420> {
  const w = frame.visibleRect?.width ?? frame.codedWidth, h = frame.visibleRect?.height ?? frame.codedHeight
  const cw = (w + 1) >> 1, ch = (h + 1) >> 1
  const rect = { x: frame.visibleRect?.x ?? 0, y: frame.visibleRect?.y ?? 0, width: w, height: h }
  const buf = new Uint8Array(w * h + 2 * cw * ch)
  if (frame.format === 'NV12') {
    const nv = new Uint8Array(w * h + 2 * cw * ch)
    await frame.copyTo(nv, { layout: [{ offset: 0, stride: w }, { offset: w * h, stride: 2 * cw }], rect } as VideoFrameCopyToOptions)
    buf.set(nv.subarray(0, w * h), 0)
    const u = w * h, v = w * h + cw * ch
    for (let i = 0; i < cw * ch; i++) {
      buf[u + i] = nv[w * h + 2 * i]
      buf[v + i] = nv[w * h + 2 * i + 1]
    }
  } else if (frame.format === 'I420') {
    await frame.copyTo(buf, { layout: [{ offset: 0, stride: w }, { offset: w * h, stride: cw }, { offset: w * h + cw * ch, stride: cw }], rect } as VideoFrameCopyToOptions)
  } else {
    throw new Error(`the decoder gave frames as ${frame.format}, not 4:2:0`)
  }
  return { width: w, height: h, y: buf.subarray(0, w * h), u: buf.subarray(w * h, w * h + cw * ch), v: buf.subarray(w * h + cw * ch), yStride: w, uvStride: cw, matrix }
}

/** The sound of [startMs, endMs]: every channel at the file's rate, cut to the stretch exactly */
export async function audioPcm(movie: Movie, src: Source, startMs: number, endMs: number): Promise<{ channels: Float32Array[]; rate: number } | null> {
  const a = movie.audio
  if (!a) return null
  const parts: Array<{ tMs: number; ch: Float32Array[] }> = []
  let failed: unknown = null
  const dec = new AudioDecoder({
    output: d => {
      try {
        const ch = Array.from({ length: d.numberOfChannels }, (_, c) => {
          const x = new Float32Array(d.numberOfFrames)
          d.copyTo(x, { planeIndex: c, format: 'f32-planar' })
          return x
        })
        parts.push({ tMs: d.timestamp / 1000, ch })
      } finally {
        d.close()
      }
    },
    error: e => { failed = e },
  })
  dec.configure({ codec: a.codec, sampleRate: a.rate, numberOfChannels: a.channels, description: a.description })
  // Every sample from a little before the start (AAC needs the frame before to decode one cleanly)
  const pick = a.samples.filter(s => toMs(a, s.cts + s.duration) >= startMs - 100 && toMs(a, s.cts) <= endMs + 50)
  try {
    for await (const { s, data } of bytesOf(src, pick)) {
      if (failed) throw failed
      dec.decode(new EncodedAudioChunk({ type: 'key', timestamp: Math.round(toMs(a, s.cts) * 1000), duration: Math.round((s.duration * 1e6) / a.timescale), data }))
    }
    await dec.flush()
  } finally {
    if (dec.state !== 'closed') dec.close()
  }
  if (failed) throw failed
  parts.sort((x, y) => x.tMs - y.tMs)
  const rate = a.rate
  const n = Math.round(((endMs - startMs) / 1000) * rate)
  const channels = Array.from({ length: a.channels }, () => new Float32Array(n))
  for (const p of parts) {
    const at = Math.round(((p.tMs - startMs) / 1000) * rate)
    for (let c = 0; c < channels.length; c++) {
      const src2 = p.ch[c] ?? p.ch[0]
      for (let i = 0; i < src2.length; i++) {
        const k = at + i
        if (k >= 0 && k < n) channels[c][k] = src2[i]
      }
    }
  }
  return { channels, rate }
}

export { gridFrames } from './grid'
