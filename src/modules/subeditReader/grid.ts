/**
 * Sub-edit's reader on the device: frames on a steady grid, as the server's FFmpeg fps filter picks them (pure:
 * no decoder here, so the tests run without one).
 */
/**
 * Frames on a steady grid as FFmpeg's fps filter picks them (round to nearest): grid frame i at
 * startMs + i·1000/rate shows the last decoded frame whose time, rounded to the grid, is at or before i (a gap
 * repeats the frame before; frames between grid points are dropped).
 */
export async function* gridFrames<T extends { tMs: number }>(frames: AsyncIterable<T>, startMs: number, endMs: number, rate: number): AsyncGenerator<{ tMs: number; frame: T }> {
  const step = 1000 / rate
  const count = Math.max(0, Math.round(((endMs - startMs) / 1000) * rate))
  let i = 0
  let held: T | null = null
  for await (const f of frames) {
    const slot = Math.round((f.tMs - startMs) / step)
    while (held && i < slot && i < count) {
      yield { tMs: startMs + i * step, frame: held }
      i++
    }
    if (i >= count) return
    if (slot >= i || !held) held = f
  }
  while (held && i < count) {
    yield { tMs: startMs + i * step, frame: held }
    i++
  }
}
