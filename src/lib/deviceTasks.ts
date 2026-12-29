/**
 * Spec 015 switches. A rollout string like "sound:100,faces:20" turns a task on for that percent
 * of videos (or users). The same id always lands in the same bucket, so a video never flips between
 * paths. Unset, empty, unknown task or 0 → off (today's behaviour). The worker has the same code
 * (worker src/lib/rollout.ts): both sides agree on every id.
 */
export function parseRollout(spec: string | undefined | null): Record<string, number> {
  const out: Record<string, number> = {}
  for (const part of (spec ?? '').split(',')) {
    const [name, pct] = part.split(':').map(s => s.trim())
    if (!name) continue
    const n = Number(pct)
    if (Number.isFinite(n)) out[name] = Math.max(0, Math.min(100, Math.round(n)))
  }
  return out
}

/** FNV-1a 32-bit of `${task}:${id}`, mod 100 */
export function bucketOf(task: string, id: string): number {
  let h = 0x811c9dc5
  const s = `${task}:${id}`
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0 }
  return h % 100
}

export function rolloutOn(spec: string | undefined | null, task: string, id: string): boolean {
  const pct = parseRollout(spec)[task] ?? 0
  if (pct <= 0) return false
  if (pct >= 100) return true
  return bucketOf(task, id) < pct
}
