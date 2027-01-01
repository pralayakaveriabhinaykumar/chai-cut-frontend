import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import zlib from 'node:zlib'
import { pipeline, type Readable } from 'node:stream'

/** (a packed page missing its last bytes is read as far as it goes, as fetch() does) */
const cutOff = { finishFlush: zlib.constants.Z_SYNC_FLUSH }

/**
 * GET from exactly the address that was checked. fetch() looks the name up again by itself, and a name made to answer
 * differently the second time could lead the server to an inside address (plan task 2.6). Redirects are not followed.
 */
export function pinnedGet(url: URL, address: string, headers: Record<string, string>, ms: number): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Readable }> {
  return new Promise((resolve, reject) => {
    const family = net.isIPv6(address) ? 6 : 4
    const req = (url.protocol === 'https:' ? https : http).request(url, {
      headers: { 'Accept-Encoding': 'gzip, deflate, br', ...headers },
      agent: false,
      signal: AbortSignal.timeout(ms),
      lookup: (_host, o, done) => (o.all ? done(null, [{ address, family }]) : done(null, address, family)),
    }, res => {
      const packed = String(res.headers['content-encoding'] ?? '').toLowerCase()
      const open = packed === 'gzip' || packed === 'x-gzip' ? zlib.createGunzip(cutOff) : packed === 'deflate' ? zlib.createInflate(cutOff) : packed === 'br' ? zlib.createBrotliDecompress() : null
      // (what goes wrong while reading is thrown to whoever reads the body)
      resolve({ status: res.statusCode ?? 0, headers: res.headers, body: open ? pipeline(res, open, () => {}) : res })
    })
    req.on('error', reject)
    req.end()
  })
}
