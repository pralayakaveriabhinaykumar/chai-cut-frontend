/**
 * Sub-edit's reader on the device: the model files, each checked against its pin (SHA-256) before it is used and
 * kept in the browser's Cache Storage under its pin, so it downloads once (about 90 MB the first time) and a
 * changed file can never be used by mistake. Where the files come from (`base`) is the server's to say.
 */
import type { ModelFiles } from './adapters'

export interface PinnedFile { name: string; sha256: string; bytes: number }

const CACHE = 'subedit-reader-models'

async function sha256Hex(b: ArrayBuffer): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', b)
  return Array.from(new Uint8Array(d), x => x.toString(16).padStart(2, '0')).join('')
}

export class PinnedModelFiles implements ModelFiles {
  private pins: Map<string, PinnedFile>
  /** Bytes fetched so far and in all (for a progress bar while the first download runs) */
  fetched = 0

  constructor(manifest: PinnedFile[], private base: string, public ortWasm: string, public visionWasm: string, public audioWasm: string,
    private fetchFn: typeof fetch = fetch, private onBytes?: (got: number) => void) {
    this.pins = new Map(manifest.map(f => [f.name, f]))
  }

  async bytes(name: string): Promise<Uint8Array> {
    const pin = this.pins.get(name)
    if (!pin) throw new Error(`no pin for ${name}`)
    const cache = typeof caches !== 'undefined' ? await caches.open(CACHE).catch(() => null) : null
    const key = `/${pin.sha256}`
    const hit = cache ? await cache.match(key) : undefined
    if (hit) {
      const b = await hit.arrayBuffer()
      if ((await sha256Hex(b)) === pin.sha256) return new Uint8Array(b)
      await cache!.delete(key)
    }
    const get = this.fetchFn                       // (called on its own: fetch refuses another object as `this`)
    const r = await get(`${this.base}/${encodeURIComponent(name)}`)
    if (!r.ok) throw new Error(`model ${name} could not be fetched (${r.status})`)
    const b = await r.arrayBuffer()
    if ((await sha256Hex(b)) !== pin.sha256) throw new Error(`model ${name} is not the pinned file`)
    this.fetched += b.byteLength
    this.onBytes?.(this.fetched)
    if (cache) await cache.put(key, new Response(b)).catch(() => {})
    return new Uint8Array(b)
  }
}
