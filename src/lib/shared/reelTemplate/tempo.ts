/**
 * "Use template" (spec 014), Stage 2: the tempo of our own music, and the songs nearest a reel's tempo.
 * Each song of the music list (modules/editor/soundLibrary.json) was measured once with the worker's beat reader
 * (template/beats.py) and saved beside the list (soundTempo.json): its tempo, how sure (score) and its beats in ms
 * from the song's start. Half and double a tempo count as the same: a song at 60 cuts on every other beat of one at 120.
 */
import saved from '../../../modules/editor/soundTempo.json'

export interface MusicTempo { tempo: number; score: number; beats: number[] }

export const MUSIC_TEMPO: Readonly<Record<string, MusicTempo>> = saved as Record<string, MusicTempo>

/** A song's saved tempo and beats, or null when it was never measured */
export function musicTempo(id: string): MusicTempo | null {
  return Object.prototype.hasOwnProperty.call(MUSIC_TEMPO, id) ? MUSIC_TEMPO[id] : null
}

/** How far tempo a is from tempo b, as a share of b, with half and double a counted as a; no tempo is never near */
export function tempoGap(a: number, b: number): number {
  if (!(a > 0) || !(b > 0)) return Infinity
  return Math.min(...[a / 2, a, a * 2].map(v => Math.abs(v - b) / b))
}

/** Songs nearest the tempo first (equal ones in the order given); within = only those that near (a share) */
export function nearestTempo<T extends { tempo: number }>(tempo: number, songs: readonly T[], within = Infinity): T[] {
  return songs
    .map((s, i) => ({ s, i, gap: tempoGap(s.tempo, tempo) }))
    .filter(x => x.gap <= within + 1e-9 && Number.isFinite(x.gap))
    .sort((x, y) => x.gap - y.gap || x.i - y.i)
    .map(x => x.s)
}
