/** A form no bigger than `max` bytes, its reading stopped as soon as it is (formData() alone reads all of it into memory first); null: not a form */
export async function formUnder(req: Request, max: number, message: string): Promise<FormData | null> {
  const tooBig = () => Object.assign(new Error(message), { status: 400, code: 'too_large' })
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
  return new Response(new Blob(parts), { headers: { 'content-type': req.headers.get('content-type') ?? '' } }).formData().catch(() => null)
}
