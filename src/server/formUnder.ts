/** A request's body no bigger than `max` bytes, its reading stopped as soon as it is; null: it was cut off on the way */
export async function bytesUnder(req: Request, max: number, message: string, status = 400): Promise<Uint8Array<ArrayBuffer> | null> {
  const parts = await partsUnder(req, max, message, status)
  return parts && new Uint8Array(await new Blob(parts).arrayBuffer())
}

/** A form no bigger than `max` bytes, its reading stopped as soon as it is (formData() alone reads all of it into memory first); null: not a form */
export async function formUnder(req: Request, max: number, message: string, status = 400): Promise<FormData | null> {
  const parts = await partsUnder(req, max, message, status)
  return parts && new Response(new Blob(parts), { headers: { 'content-type': req.headers.get('content-type') ?? '' } }).formData().catch(() => null)
}

async function partsUnder(req: Request, max: number, message: string, status: number): Promise<Uint8Array<ArrayBuffer>[] | null> {
  const tooBig = () => Object.assign(new Error(message), { status, code: 'too_large' })
  if (Number(req.headers.get('content-length')) > max) throw tooBig()
  const parts: Uint8Array<ArrayBuffer>[] = []
  let size = 0
  const reader = req.body?.getReader()
  while (reader) {
    // (the phone lost its connection halfway: not a form)
    const part = await reader.read().catch(() => null)
    if (!part) return null
    const { done, value } = part
    if (done) break
    size += value.byteLength
    if (size > max) { await reader.cancel().catch(() => {}); throw tooBig() }
    parts.push(value as Uint8Array<ArrayBuffer>)
  }
  return parts
}
