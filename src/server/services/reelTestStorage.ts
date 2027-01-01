import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

// A tiny stand-in for R2 on 127.0.0.1, for tests only (never imported by the website): files are kept in memory.
// It answers just what ingest.ts and account.ts send: HEAD a file, GET a part of one, PUT a file, list a folder (ListObjectsV2),
// delete one or many (DeleteObjects). Both path style (/bucket/key) and host style are read. Anything else answers 501
// and is written to `unknown`, so a test can see a call it did not expect.

export interface FakeR2 {
  url: string
  bucket: string
  files: Map<string, number>
  unknown: string[]
  put(key: string, size?: number): void
  close(): Promise<void>
}

/** ftyp, then moov > mvhd: 1,000 units a second, 60,000 long */
const MINUTE_MP4 = Buffer.alloc(132)
MINUTE_MP4.writeUInt32BE(16, 0); MINUTE_MP4.write('ftypisom', 4, 'latin1')
MINUTE_MP4.writeUInt32BE(116, 16); MINUTE_MP4.write('moov', 20, 'latin1')
MINUTE_MP4.writeUInt32BE(108, 24); MINUTE_MP4.write('mvhd', 28, 'latin1')
MINUTE_MP4.writeUInt32BE(1000, 44); MINUTE_MP4.writeUInt32BE(60_000, 48)

const xmlEscape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const xmlUnescape = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')

function body(req: IncomingMessage): Promise<Buffer> {
  return new Promise((ok, no) => { const parts: Buffer[] = []; req.on('data', c => parts.push(c)); req.on('end', () => ok(Buffer.concat(parts))); req.on('error', no) })
}

export async function startFakeR2(bucket = 'test-bucket'): Promise<FakeR2> {
  const files = new Map<string, number>(), at = new Map<string, Date>()
  const unknown: string[] = []

  async function answer(req: IncomingMessage, res: ServerResponse) {
    const u = new URL(req.url ?? '/', 'http://x')
    const host = (req.headers.host ?? '').split(':')[0]
    let path = decodeURIComponent(u.pathname.replace(/^\//, ''))
    // path style: /bucket/key; host style: bucket.127.0.0.1/key
    if (!host.startsWith(`${bucket}.`)) {
      if (path !== bucket && !path.startsWith(`${bucket}/`)) { unknown.push(`${req.method} ${req.url} (bucket?)`); res.writeHead(404).end(); return }
      path = path.slice(bucket.length + 1)
    }
    const data = await body(req)
    const xml = (s: string) => res.writeHead(200, { 'Content-Type': 'application/xml' }).end(`<?xml version="1.0" encoding="UTF-8"?>${s}`)

    if (req.method === 'HEAD' && path) {
      const size = files.get(path)
      if (size == null) { res.writeHead(404).end(); return }
      res.writeHead(200, { 'Content-Length': String(size), 'Content-Type': 'video/mp4', ETag: '"x"', 'Last-Modified': (at.get(path) ?? new Date()).toUTCString() }).end(); return
    }
    if (req.method === 'GET' && path && files.has(path)) {
      // (part of a file: every file is a one-minute MP4's header, then zeros)
      const [from, to] = (/(\d+)-(\d+)/.exec(req.headers.range ?? '') ?? [0, 0, files.get(path)! - 1]).slice(1).map(Number)
      res.writeHead(206, { ETag: '"x"' }).end(Buffer.concat([MINUTE_MP4, Buffer.alloc(Math.max(0, to + 1 - MINUTE_MP4.length))]).subarray(from, Math.min(to + 1, files.get(path)!))); return
    }
    if (req.method === 'PUT' && path) { files.set(path, data.length); at.set(path, new Date()); res.writeHead(200, { ETag: '"x"' }).end(); return }
    if (req.method === 'GET' && !path && u.searchParams.get('list-type') === '2') {
      const prefix = u.searchParams.get('prefix') ?? ''
      const keys = [...files.keys()].filter(k => k.startsWith(prefix)).sort()
      xml(`<ListBucketResult><Name>${bucket}</Name><Prefix>${xmlEscape(prefix)}</Prefix><KeyCount>${keys.length}</KeyCount><MaxKeys>1000</MaxKeys><IsTruncated>false</IsTruncated>${
        keys.map(k => `<Contents><Key>${xmlEscape(k)}</Key><Size>${files.get(k)}</Size></Contents>`).join('')}</ListBucketResult>`)
      return
    }
    if (req.method === 'POST' && !path && u.searchParams.has('delete')) {
      const keys = [...data.toString('utf8').matchAll(/<Key>([\s\S]*?)<\/Key>/g)].map(m => xmlUnescape(m[1]))
      for (const k of keys) files.delete(k)
      xml(`<DeleteResult>${keys.map(k => `<Deleted><Key>${xmlEscape(k)}</Key></Deleted>`).join('')}</DeleteResult>`)
      return
    }
    if (req.method === 'DELETE' && path) { files.delete(path); res.writeHead(204).end(); return }
    unknown.push(`${req.method} ${req.url}`)
    res.writeHead(501).end()
  }

  const server = createServer((req, res) => { answer(req, res).catch(() => res.writeHead(500).end()) })
  await new Promise<void>(ok => server.listen(0, '127.0.0.1', ok))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`, bucket, files, unknown,
    put: (key, size = 1000) => { files.set(key, size); at.set(key, new Date()) },
    close: () => new Promise(ok => server.close(() => ok())),
  }
}

/** Point the website's storage and database settings at the fakes / the local database. Call before importing @/lib/r2 or @/lib/db. */
export function useLocalTestSettings(r2: FakeR2) {
  process.env.R2_ENDPOINT = r2.url
  process.env.R2_BUCKET = r2.bucket
  process.env.R2_ACCESS_KEY_ID = 'test'
  process.env.R2_SECRET_ACCESS_KEY = 'test'
}
