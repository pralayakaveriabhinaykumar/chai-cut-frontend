/**
 * "Edit video" for a reel: another song under the same shots. (The worker's src/lib/reelPanelSong.ts has the same function, for a song that
 * is sent with the change: keep them so)
 */
export interface SongBeats { beats: number[]; downbeats?: number[]; drop_ms: number | null; seconds: number }
const FRAME = 1000 / 30, SHORTEST = 12, LEAST = 90, LONGEST = 1800

/** lengths: of the shots, in pictures. hit: the shot on the big moment (-1: none). most: the pictures the film of each gives */
export function onBeats(lengths: number[], hit: number, song: SongBeats, most: number[] = []): { from_ms: number; frames: number[] } {
  const total = lengths.reduce((a, b) => a + b, 0), starts = lengths.map((_, k) => lengths.slice(0, k).reduce((a, b) => a + b, 0)), ms = total * FRAME, end = song.seconds * 1000 - 300
  const near = (t: number, on: number[]) => on.reduce((a, b) => Math.abs(b - t) < Math.abs(a - t) ? b : a, on[0] ?? 0), room = Math.max(0, end - ms)
  // where it begins: so that its big moment comes where the reel has its own
  const want = song.drop_ms === null ? song.downbeats?.[0] ?? 0 : Math.max(0, song.drop_ms - (hit > 0 ? starts[hit] * FRAME : ms * 0.4)), begins = song.beats.filter(b => b <= room)
  const from_ms = Math.round(begins.length ? near(Math.min(want, room), begins) : Math.min(want, room))
  const beats = song.beats.filter(b => b <= end).map(b => Math.round((b - from_ms) / FRAME)).filter(f => f > 0), drop = song.drop_ms === null || hit <= 0 ? null : Math.round((song.drop_ms - from_ms) / FRAME)
  const lands = drop !== null && drop >= SHORTEST * hit && Math.abs(drop - starts[hit]) <= 30 ? drop : null
  // every edge to the beat nearest to it, unless that is far (a song with few beats) or past the end of the film
  const edges: number[] = [0]
  for (let k = 1; k <= lengths.length; k++) {
    const was = k === lengths.length ? total : starts[k], left = edges[k - 1], own = lengths[k - 1], least = Math.min(SHORTEST, own), longest = Math.max(own, most[k - 1] ?? own * 2)
    const far = Math.max(8, 0.45 * Math.min(own, lengths[k] ?? own)), last = lands !== null && k < hit ? lands - SHORTEST * (hit - k) : k === lengths.length ? LONGEST : Infinity
    const free = beats.filter(b => b >= left + least && b <= left + longest && b <= last && Math.abs(b - was) <= far)
    // (the one before the hit may run a little slower, so that the hit is met)
    edges.push(k === hit && lands !== null && lands >= left + least && lands <= left + longest * 1.3 ? lands : free.length ? near(was, free) : Math.max(left + least, Math.min(was, left + longest, last)))
  }
  const frames = lengths.map((_, k) => edges[k + 1] - edges[k])
  // (never a reel too short to be one, nor one the song is too short for)
  return edges.at(-1)! < LEAST || from_ms + edges.at(-1)! * FRAME > song.seconds * 1000 ? { from_ms: Math.min(from_ms, Math.max(0, Math.floor(song.seconds * 1000 - ms))), frames: lengths } : { from_ms, frames }
}
