/**
 * Spec 015 T011 (D1): the sound track of an MP4 / MOV copied out as an .m4a, without decoding.
 *
 * The file is read in pieces (`slice()`): only the top-level box headers and the `moov` (the index)
 * are read into memory, never the media data. mp4box.js (BSD-3) reads the index of the first sound
 * track; the .m4a is then written as ftyp + mdat + moov, where the mdat's contents are slices of the
 * picked file itself (a Blob made of Blob slices: the browser streams them from the file when the
 * Blob is uploaded). Memory stays flat whatever the length: only the sample tables are held.
 *
 * The AAC frames are not changed: the same bytes, sizes and times as `ffmpeg -i in -vn -c:a copy`
 * (soundCopy.test.ts checks this against the local ffmpeg). The sound track's edit list is kept, so the
 * words line up with the video exactly as they do in the original.
 *
 * Anything else (MKV, AVI, fragmented MP4, PCM or Opus sound, a broken file) gives `ok: false`, and
 * the upload goes today's way (the server reads the sound from the video).
 *
 * Runs anywhere JS runs: the device's Web Worker (engine.worker.ts) and Node (the tests).
 */
import { createFile, Log } from 'mp4box'

export type SoundCopyResult =
  | { ok: true; blob: Blob; durationMs: number }
  | { ok: false; reason: 'no-sound' | 'not-supported' | 'error' }

/** A File / Blob (only `size` and `slice` are used) */
export interface FileLike { size: number; slice(start?: number, end?: number): Blob }

/** A moov bigger than this is not a normal upload (a 3-hour phone video's is ≈20 MB) */
const MAX_MOOV = 256 * 1024 * 1024
/** Top-level boxes looked at before giving up (a normal file has 3–6) */
const MAX_TOP_BOXES = 10_000
/** Samples per chunk in the written file */
const CHUNK = 512
/** Top-level boxes a QuickTime / ISO file may start with */
const FIRST_BOXES = new Set(['ftyp', 'wide', 'free', 'skip', 'mdat', 'moov', 'pnot', 'uuid'])
/** MPEG-4 audio object types that are AAC (esds objectTypeIndication) */
const AAC_OTI = new Set([0x40, 0x66, 0x67, 0x68])

class NotSupported extends Error {}
class NoSound extends Error {}

export async function copySound(file: FileLike, opts: { signal?: AbortSignal } = {}): Promise<SoundCopyResult> {
  try {
    const check = () => { if (opts.signal?.aborted) throw new Error('aborted') }
    check()
    const top = await walkTop(file, check)
    check()
    const result = await build(file, top)
    check()
    return result
  } catch (e) {
    if (e instanceof NotSupported) return { ok: false, reason: 'not-supported' }
    if (e instanceof NoSound) return { ok: false, reason: 'no-sound' }
    return { ok: false, reason: 'error' }
  }
}

async function read(file: FileLike, start: number, end: number): Promise<Uint8Array> {
  return new Uint8Array(await file.slice(start, end).arrayBuffer())
}
const fourcc = (b: Uint8Array, at: number) => String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3])
const u32 = (b: Uint8Array, at: number) => ((b[at] << 24) >>> 0) + (b[at + 1] << 16) + (b[at + 2] << 8) + b[at + 3]
const u64 = (b: Uint8Array, at: number) => u32(b, at) * 2 ** 32 + u32(b, at + 4)
const printable = (s: string) => /^[\x20-\x7e]{4}$/.test(s)

interface Top { ftyp: Uint8Array | null; moov: Uint8Array }

/** The top-level boxes: the ftyp and the moov read, everything else (the media data) skipped */
async function walkTop(file: FileLike, check: () => void): Promise<Top> {
  if (file.size < 16) throw new NotSupported()
  let off = 0
  let ftyp: Uint8Array | null = null
  let moov: Uint8Array | null = null
  for (let n = 0; off + 8 <= file.size && n < MAX_TOP_BOXES; n++) {
    check()
    const h = await read(file, off, Math.min(file.size, off + 16))
    const type = fourcc(h, 4)
    if (n === 0 && !FIRST_BOXES.has(type)) throw new NotSupported()   // MKV, AVI, not a video
    if (!printable(type)) throw new Error('bad box')
    let size = u32(h, 0)
    let header = 8
    if (size === 1) { if (h.length < 16) throw new Error('bad box'); size = u64(h, 8); header = 16 }
    else if (size === 0) size = file.size - off
    if (size < header) throw new Error('bad box')
    if (off + size > file.size) {
      // (a cut-off file: a moov missing or partly there is an error, not a different format)
      throw new Error('truncated')
    }
    if (type === 'moof') throw new NotSupported()   // fragmented MP4
    if (type === 'ftyp' && !ftyp && size <= 4096) ftyp = await read(file, off, off + size)
    if (type === 'moov') {
      if (size > MAX_MOOV) throw new NotSupported()
      moov = await read(file, off, off + size)
    }
    off += size
  }
  if (!moov) throw new Error('no moov')
  return { ftyp, moov }
}

/** The moov's child boxes: [type, start, size] */
function children(b: Uint8Array, start: number, end: number): Array<[string, number, number]> {
  const out: Array<[string, number, number]> = []
  let at = start
  while (at + 8 <= end) {
    let size = u32(b, at)
    if (size === 1) size = u64(b, at + 8)
    else if (size === 0) size = end - at
    if (size < 8 || at + size > end) throw new Error('bad moov')
    out.push([fourcc(b, at + 4), at, size])
    at += size
  }
  return out
}

/** The handler type of a trak ('soun', 'vide', …): the 4 bytes after hdlr's version, flags and pre_defined */
function handlerOf(b: Uint8Array, start: number, size: number): string | null {
  for (let i = start + 8; i + 16 <= start + size; i++) {
    if (b[i] === 0x68 && fourcc(b, i) === 'hdlr') return fourcc(b, i + 12)
  }
  return null
}

/** The `esds` box inside a sample entry (directly, or in a QuickTime `wave` box): its bytes */
function findEsds(b: Uint8Array, start: number, end: number): Uint8Array | null {
  for (let i = start + 4; i + 4 <= end; i++) {
    if (b[i] !== 0x65 || fourcc(b, i) !== 'esds') continue
    const size = u32(b, i - 4)
    if (size >= 12 && i - 4 + size <= end) return b.slice(i - 4, i - 4 + size)
  }
  return null
}

/** The objectTypeIndication in an esds box (ES_Descriptor → DecoderConfigDescriptor) */
function esdsObjectType(esds: Uint8Array): number | null {
  let at = 12
  const len = () => { let n = 0; for (let k = 0; k < 4; k++) { const c = esds[at++]; n = (n << 7) | (c & 0x7f); if (!(c & 0x80)) break } return n }
  if (esds[at++] !== 0x03) return null
  len()
  at += 2                       // ES_ID
  const flags = esds[at++]
  if (flags & 0x80) at += 2      // streamDependenceFlag
  if (flags & 0x40) at += 1 + esds[at]   // URL_Flag
  if (flags & 0x20) at += 2      // OCRstreamFlag
  if (esds[at++] !== 0x04) return null
  len()
  return at < esds.length ? esds[at] : null
}

interface Track {
  movieTimescale: number
  mediaTimescale: number
  language: number
  channels: number
  sampleRate: number
  esds: Uint8Array
  elst: Array<{ segment_duration: number; media_time: number; media_rate_integer: number; media_rate_fraction: number }> | null
  sizes: Uint32Array
  durations: Uint32Array
  /** Contiguous runs of the samples in the picked file: [start, end) */
  runs: Array<[number, number]>
}

/** Reads the first sound track's index with mp4box.js (given a moov holding only that track) */
function readTrack(top: Top, fileSize: number): Track {
  const moov = top.moov
  const kids = children(moov, 8, moov.length)
  if (kids.some(([t]) => t === 'mvex')) throw new NotSupported()   // fragmented MP4
  const mvhd = kids.find(([t]) => t === 'mvhd')
  if (!mvhd) throw new Error('no mvhd')
  const soun = kids.find(([t, s, n]) => t === 'trak' && handlerOf(moov, s, n) === 'soun')
  if (!soun) throw new NoSound()
  // A moov with only the movie header and the sound track: mp4box then builds sample lists for that
  // track alone (a 2-hour video's frames would otherwise be tens of MB of objects)
  const ftyp = top.ftyp ?? new Uint8Array([0, 0, 0, 16, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 2, 0])
  const moovSize = 8 + mvhd[2] + soun[2]
  const stream = new Uint8Array(ftyp.length + moovSize)
  stream.set(ftyp, 0)
  const m = ftyp.length
  stream.set([moovSize >>> 24, (moovSize >>> 16) & 255, (moovSize >>> 8) & 255, moovSize & 255, 0x6d, 0x6f, 0x6f, 0x76], m)
  stream.set(moov.subarray(mvhd[1], mvhd[1] + mvhd[2]), m + 8)
  stream.set(moov.subarray(soun[1], soun[1] + soun[2]), m + 8 + mvhd[2])

  Log.setLogLevel(() => {})
  const iso = createFile()
  // Only the boxes are parsed: mp4box's own sample list (one object per AAC frame, ≈170 MB for a 2-hour
  // file) is never built; the tables are read into typed arrays below instead
  iso.sampleListBuilt = true
  const ab = stream.buffer.slice(stream.byteOffset, stream.byteOffset + stream.byteLength) as ArrayBuffer & { fileStart: number }
  ab.fileStart = 0
  iso.appendBuffer(ab as never)
  iso.flush()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const trak = (iso.moov?.traks?.[0] ?? null) as any
  if (!trak?.mdia?.minf?.stbl) throw new Error('index not read')
  const stbl = trak.mdia.minf.stbl
  const entry = stbl.stsd?.entries?.[0]
  if (!entry || entry.type !== 'mp4a') throw new NotSupported()   // PCM, Opus, AC-3, encrypted…
  const esds = findEsds(stream, entry.start, entry.start + entry.size)
  if (!esds) throw new NotSupported()
  const oti = esdsObjectType(esds)
  if (oti == null || !AAC_OTI.has(oti)) throw new NotSupported()
  if (stbl.stsd.entries.length > 1) throw new NotSupported()
  const { sizes, durations, runs } = sampleTables(stbl, fileSize)
  // mdhd's language (15 bits, packed): after the times (32- or 64-bit by version)
  const mdhdAt = trak.mdia.mdhd.start as number
  const v1 = stream[mdhdAt + 8] === 1
  const langAt = mdhdAt + 12 + (v1 ? 28 : 16)
  const language = ((stream[langAt] << 8) | stream[langAt + 1]) & 0x7fff
  const elstEntries = trak.edts?.elst?.entries as Track['elst'] | undefined
  return {
    movieTimescale: iso.moov!.mvhd.timescale,
    mediaTimescale: trak.mdia.mdhd.timescale,
    language: language || 0x55c4, // 'und'
    channels: entry.channel_count >= 1 && entry.channel_count <= 8 ? entry.channel_count : 2,
    sampleRate: entry.samplerate || trak.mdia.mdhd.timescale,
    esds,
    elst: elstEntries?.length ? elstEntries : null,
    sizes,
    durations,
    runs,
  }
}

/**
 * The sound track's sample tables (stsz, stts, stsc, stco / co64) as typed arrays: each frame's size,
 * duration and place in the picked file, joined into contiguous runs. The same mapping mp4box uses.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function sampleTables(stbl: any, fileSize: number): Pick<Track, 'sizes' | 'durations' | 'runs'> {
  const stsz = stbl.stsz
  const stts = stbl.stts
  const stsc = stbl.stsc
  const stco = stbl.stco ?? stbl.co64
  if (!stsz?.sample_sizes || !stts?.sample_counts || !stsc?.first_chunk || !stco?.chunk_offsets) throw new NotSupported()   // stz2, broken tables
  const n: number = stsz.sample_sizes.length
  if (!n) throw new NoSound()
  const sizes = new Uint32Array(n)
  const durations = new Uint32Array(n)
  const runs: Array<[number, number]> = []
  // durations from the stts runs
  let at = 0
  for (let r = 0; r < stts.sample_counts.length && at < n; r++) {
    for (let k = 0; k < stts.sample_counts[r] && at < n; k++) durations[at++] = stts.sample_deltas[r]
  }
  if (at < n) throw new Error('stts short')
  // offsets: samples fill chunks in order; stsc says how many per chunk from each first_chunk on
  const chunks: number[] = stco.chunk_offsets
  let sample = 0
  for (let run = 0; run < stsc.first_chunk.length && sample < n; run++) {
    const firstChunk = stsc.first_chunk[run]
    const lastChunk = run + 1 < stsc.first_chunk.length ? stsc.first_chunk[run + 1] - 1 : chunks.length
    const perChunk = stsc.samples_per_chunk[run]
    if (!(perChunk > 0) || firstChunk < 1) throw new Error('bad stsc')
    for (let c = firstChunk; c <= lastChunk && sample < n; c++) {
      let off = chunks[c - 1]
      if (off == null) throw new Error('chunk outside the table')
      for (let k = 0; k < perChunk && sample < n; k++, sample++) {
        const size = stsz.sample_sizes[sample]
        if (!(size > 0) || off < 0 || off + size > fileSize) throw new Error('sample outside the file')
        sizes[sample] = size
        const last = runs[runs.length - 1]
        if (last && last[1] === off) last[1] += size
        else runs.push([off, off + size])
        off += size
      }
    }
  }
  if (sample < n) throw new Error('samples without a chunk')
  return { sizes, durations, runs }
}

async function build(file: FileLike, top: Top): Promise<SoundCopyResult> {
  const t = readTrack(top, file.size)
  const n = t.sizes.length
  let dataSize = 0
  let mediaDuration = 0
  for (let i = 0; i < n; i++) { dataSize += t.sizes[i]; mediaDuration += t.durations[i] }

  const ftyp = box('ftyp', str('M4A '), be32(0x200), str('M4A '), str('mp42'), str('isom'))
  const large = dataSize + 8 > 0xffffffff
  const mdatHeader = large ? cat(be32(1), str('mdat'), be64(dataSize + 16)) : cat(be32(dataSize + 8), str('mdat'))
  const dataStart = ftyp.length + mdatHeader.length

  // Presentation length, in the movie's timescale: the edit list's, else the samples'
  const toMovie = (d: number) => Math.round((d * t.movieTimescale) / t.mediaTimescale)
  const presented = t.elst
    ? t.elst.reduce((a, e) => a + e.segment_duration, 0)
    : toMovie(mediaDuration)
  const durationMs = Math.round((presented * 1000) / t.movieTimescale)

  const moov = box('moov',
    mvhd(t.movieTimescale, presented),
    box('trak',
      tkhd(presented),
      ...(t.elst ? [box('edts', elst(t.elst))] : []),
      box('mdia',
        mdhd(t.mediaTimescale, mediaDuration, t.language),
        full('hdlr', 0, 0, be32(0), str('soun'), be32(0), be32(0), be32(0), new TextEncoder().encode('SoundHandler\0')),
        box('minf',
          full('smhd', 0, 0, be16(0), be16(0)),
          box('dinf', full('dref', 0, 0, be32(1), full('url ', 0, 1))),
          box('stbl',
            full('stsd', 0, 0, be32(1), mp4a(t)),
            stts(t.durations),
            stsc(n),
            stsz(t.sizes),
            chunkOffsets(t.sizes, dataStart),
          ),
        ),
      ),
    ),
  )
  const parts: BlobPart[] = [ftyp as BlobPart, mdatHeader as BlobPart]
  for (const [s, e] of t.runs) parts.push(file.slice(s, e))
  parts.push(moov as BlobPart)
  const blob = new Blob(parts, { type: 'audio/mp4' })
  if (blob.size !== dataStart + dataSize + moov.length) throw new Error('size mismatch')
  return { ok: true, blob, durationMs }
}

// ── Writing boxes ────────────────────────────────────────────────────────────

function cat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0))
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}
const str = (s: string) => new Uint8Array([...s].map(c => c.charCodeAt(0)))
function be16(v: number) { return new Uint8Array([(v >>> 8) & 255, v & 255]) }
function be32(v: number) { return new Uint8Array([(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]) }
function be64(v: number) { return cat(be32(Math.floor(v / 2 ** 32)), be32(v >>> 0)) }
function box(type: string, ...body: Uint8Array[]): Uint8Array {
  const inner = cat(...body)
  return cat(be32(inner.length + 8), str(type), inner)
}
function full(type: string, version: number, flags: number, ...body: Uint8Array[]): Uint8Array {
  return box(type, new Uint8Array([version, (flags >>> 16) & 255, (flags >>> 8) & 255, flags & 255]), ...body)
}
const fits32 = (v: number) => v <= 0xffffffff
const MATRIX = cat(be32(0x10000), be32(0), be32(0), be32(0), be32(0x10000), be32(0), be32(0), be32(0), be32(0x40000000))

function mvhd(timescale: number, duration: number) {
  const v = fits32(duration) ? 0 : 1
  const times = v ? cat(be64(0), be64(0), be32(timescale), be64(duration)) : cat(be32(0), be32(0), be32(timescale), be32(duration))
  return full('mvhd', v, 0, times, be32(0x10000), be16(0x100), new Uint8Array(10), MATRIX, new Uint8Array(24), be32(2))
}
function tkhd(duration: number) {
  const v = fits32(duration) ? 0 : 1
  const times = v ? cat(be64(0), be64(0), be32(1), be32(0), be64(duration)) : cat(be32(0), be32(0), be32(1), be32(0), be32(duration))
  // enabled + in the movie; layer 0, alternate group 1, volume 1.0, no picture size
  return full('tkhd', v, 3, times, new Uint8Array(8), be16(0), be16(1), be16(0x100), be16(0), MATRIX, be32(0), be32(0))
}
function elst(entries: NonNullable<Track['elst']>) {
  const v = entries.every(e => fits32(e.segment_duration) && e.media_time >= -1 && e.media_time <= 0x7fffffff) ? 0 : 1
  const rows = entries.map(e => cat(
    v ? be64(e.segment_duration) : be32(e.segment_duration),
    v ? (e.media_time < 0 ? new Uint8Array(8).fill(255) : be64(e.media_time)) : be32(e.media_time < 0 ? 0xffffffff : e.media_time),
    be16(e.media_rate_integer), be16(e.media_rate_fraction),
  ))
  return full('elst', v, 0, be32(entries.length), ...rows)
}
function mdhd(timescale: number, duration: number, language: number) {
  const v = fits32(duration) ? 0 : 1
  const times = v ? cat(be64(0), be64(0), be32(timescale), be64(duration)) : cat(be32(0), be32(0), be32(timescale), be32(duration))
  return full('mdhd', v, 0, times, be16(language), be16(0))
}
function mp4a(t: Track) {
  const rate = t.sampleRate <= 0xffff ? t.sampleRate : 0
  return box('mp4a', new Uint8Array(6), be16(1), new Uint8Array(8), be16(t.channels), be16(16), be16(0), be16(0), be32(rate * 0x10000), t.esds)
}
function stts(durations: Uint32Array) {
  const rows: Uint8Array[] = []
  let count = 0
  let cur = -1
  for (let i = 0; i < durations.length; i++) {
    if (durations[i] === cur) { count++; continue }
    if (count) rows.push(cat(be32(count), be32(cur)))
    cur = durations[i]; count = 1
  }
  if (count) rows.push(cat(be32(count), be32(cur)))
  return full('stts', 0, 0, be32(rows.length), ...rows)
}
function stsc(n: number) {
  const chunks = Math.ceil(n / CHUNK)
  const rest = n - (chunks - 1) * CHUNK
  const rows = [cat(be32(1), be32(Math.min(CHUNK, n)), be32(1))]
  if (chunks > 1 && rest !== CHUNK) rows.push(cat(be32(chunks), be32(rest), be32(1)))
  return full('stsc', 0, 0, be32(rows.length), ...rows)
}
function stsz(sizes: Uint32Array) {
  const body = new Uint8Array(sizes.length * 4)
  const dv = new DataView(body.buffer)
  for (let i = 0; i < sizes.length; i++) dv.setUint32(i * 4, sizes[i])
  return full('stsz', 0, 0, be32(0), be32(sizes.length), body)
}
function chunkOffsets(sizes: Uint32Array, dataStart: number) {
  const offsets: number[] = []
  let at = dataStart
  for (let i = 0; i < sizes.length; i++) {
    if (i % CHUNK === 0) offsets.push(at)
    at += sizes[i]
  }
  const big = !fits32(offsets[offsets.length - 1])
  const body = new Uint8Array(offsets.length * (big ? 8 : 4))
  const dv = new DataView(body.buffer)
  offsets.forEach((o, i) => {
    if (big) { dv.setUint32(i * 8, Math.floor(o / 2 ** 32)); dv.setUint32(i * 8 + 4, o >>> 0) } else dv.setUint32(i * 4, o)
  })
  return full(big ? 'co64' : 'stco', 0, 0, be32(offsets.length), body)
}
