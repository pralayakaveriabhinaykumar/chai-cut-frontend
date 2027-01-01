import { GetObjectCommand } from '@aws-sdk/client-s3'
import { r2, R2_BUCKET } from '@/lib/r2'

/**
 * A stored upload looked at by our server: what kind of file it is, and how long. The phone or browser says a length
 * too, but a 30-minute video said to be 1 second must not be charged as one (plan task 2.5). Only the file's own
 * headers are read, a few KB, wherever they sit in it.
 * shortcut: a header made by hand to say a shorter length is believed, measure the sound in the worker if it happens.
 */
export type Measured =
  | { kind: 'video'; ms: number }
  /** A real kind of file that is no video, renamed: what it is, in plain words */
  | { kind: 'other'; what: string }
  /** Could be a video we can't measure here (MKV, WebM, AVI, …): the worker finds its length */
  | { kind: 'unknown' }

/** Reads bytes `from` to `to` (both included) of the file */
export type ReadPart = (from: number, to: number) => Promise<Buffer>

const OTHER: [string, number[]][] = [
  ['a ZIP or Office file', [0x50, 0x4b, 0x03, 0x04]],
  ['an empty ZIP file', [0x50, 0x4b, 0x05, 0x06]],
  ['a PDF', [0x25, 0x50, 0x44, 0x46]],
  ['a RAR file', [0x52, 0x61, 0x72, 0x21]],
  ['a 7z file', [0x37, 0x7a, 0xbc, 0xaf]],
  ['a GZIP file', [0x1f, 0x8b, 0x08]],
  ['a picture', [0xff, 0xd8, 0xff]],
  ['a picture', [0x89, 0x50, 0x4e, 0x47]],
  ['a picture', [0x47, 0x49, 0x46, 0x38]],
]
/** A photo in an MP4-like wrapper (HEIC, AVIF) */
const PHOTO_BRANDS = ['heic', 'heix', 'heif', 'mif1', 'avif']
/** What an MP4 or MOV can start with */
const FIRST_BOXES = ['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip', 'pnot']

interface Box { type: string; start: number; body: number; end: number }
async function boxAt(read: ReadPart, at: number, end: number): Promise<Box | null> {
  if (at + 8 > end) return null
  const b = await read(at, Math.min(at + 15, end - 1))
  let size = b.readUInt32BE(0), head = 8
  if (size === 1) { if (b.length < 16) return null; size = Number(b.readBigUInt64BE(8)); head = 16 }
  if (size === 0) size = end - at            // (to the end of the file)
  return size < head ? null : { type: b.toString('latin1', 4, 8), start: at, body: at + head, end: at + size }
}
/** The first box of this type between two places; at most 200 looked at, so a broken file can't keep us reading */
async function findBox(read: ReadPart, type: string, from: number, end: number): Promise<Box | null> {
  for (let at = from, n = 0; n < 200; n++) {
    const box = await boxAt(read, at, end)
    if (!box) return null
    if (box.type === type) return box
    at = box.end
  }
  return null
}

export async function measure(read: ReadPart, size: number): Promise<Measured> {
  if (size < 16) return { kind: 'other', what: 'an empty file' }
  const head = await read(0, 15)
  const other = OTHER.find(([, sign]) => sign.every((byte, i) => head[i] === byte))
  if (other) return { kind: 'other', what: other[0] }
  const first = head.toString('latin1', 4, 8)
  if (!FIRST_BOXES.includes(first)) return { kind: 'unknown' }
  if (first === 'ftyp' && PHOTO_BRANDS.includes(head.toString('latin1', 8, 12))) return { kind: 'other', what: 'a picture' }
  const moov = await findBox(read, 'moov', 0, size)
  const mvhd = moov && await findBox(read, 'mvhd', moov.body, Math.min(moov.end, size))
  if (!mvhd || mvhd.body + 32 > size) return { kind: 'unknown' }
  // (written in pieces, as some recorders do: the header's length can be the first piece's alone)
  if (await findBox(read, 'mvex', moov.body, Math.min(moov.end, size))) return { kind: 'unknown' }
  const m = await read(mvhd.body, mvhd.body + 31)
  const [scale, length] = m[0] === 1 ? [m.readUInt32BE(20), Number(m.readBigUInt64BE(24))] : [m.readUInt32BE(12), m.readUInt32BE(16)]
  const ms = scale > 0 ? Math.round(length / scale * 1000) : 0
  // (0, or "not known": a video saved while it was being recorded)
  return ms > 0 && length !== 0xffffffff && ms < 7 * 86_400_000 ? { kind: 'video', ms } : { kind: 'unknown' }
}

/** A file in our storage */
export function measureStored(key: string, size: number): Promise<Measured> {
  return measure(async (from, to) => {
    const r = await r2.send(new GetObjectCommand({ Bucket: R2_BUCKET, Key: key, Range: `bytes=${from}-${to}` }))
    return Buffer.from(await r.Body!.transformToByteArray())
  }, size)
}

/** The browser and the file's header say a length a little differently: within this, the one the user was asked about stands */
const CLOSE_MS = 1_000

/** The length an upload is counted and charged at, whatever was said: null = not known yet, the worker finds it */
export function trueLength(m: Measured, saidMs: number | null): number | null {
  if (m.kind !== 'video') return null
  return saidMs != null && Math.abs(saidMs - m.ms) <= CLOSE_MS ? saidMs : m.ms
}
