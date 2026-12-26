// Copy of mobileR src/editor/subedit/speaker.ts @ aead0b7 (scripts/sync-subedit.mjs). KEEP IN STEP: change it in mobileR, never here.
import type { Cast, CastSighting, SubEditOptions } from './types'

/**
 * Who is talking, moment by moment, worked out over the whole clip at once.
 *
 * Two witnesses for every person at every moment:
 *   • their lips against the sound (LR-ASD, a sighting's `s`): above 0 talking;
 *   • the voice heard against theirs (VoiceID, the cast's `voices`): known for anyone whose lips were
 *     sure for a couple of seconds somewhere in the clip.
 * Together they settle what one can't: a side-on mouth behind a microphone (the voice knows), two
 * people laughing while one talks (the voice knows), someone heard for the first time (the lips know),
 * and somebody talking who isn't in the picture (the voice says it's none of those here).
 *
 * The answer is the most likely story over each camera shot: at each moment one of the people there, or
 * nobody there. Changing talker costs something, so a "yeah", a laugh or one wrong reading never takes
 * over, and pauses belong to whoever was talking; a real reply wins within about half a second.
 */

/** Quieter than this nobody's talking (a pause keeps its talker) */
const SILENT = 0.12
/** What a change of talker must be worth: evidence × seconds (a sure reply, 4 against −3, takes 0.35 s) */
const CHANGE = 2.4
/** Voices this alike are the same person's (theirs read about 0.5–0.8, others' under 0.25) */
const SAME_VOICE = 0.35

export interface Talking {
  /** Who talks at each frame: a person in the picture, or null (nobody in it) */
  who: (number | null)[]
  /** Per person: how sure it is they're talking (−6…6), 0 where there's nothing to go by */
  evidence: Map<number, number[]>
  /** True when the reading had anything to tell talkers by */
  known: boolean
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))

export function whoTalks(cast: Cast, opts: SubEditOptions, ids: number[], resolve: (p: number) => number, shots: [number, number][],
  kinds: Map<number, (CastSighting['k'] | null)[]>, fallback: Map<number, number[]>): Talking {
  const n = cast.frames.length
  const known = cast.frames.some((f) => f.s.some((s) => s.s != null))
  const evidence = new Map<number, number[]>(ids.map((id) => [id, new Array(n).fill(0)]))

  if (known) {
    const lips = new Map<number, (number | null)[]>(ids.map((id) => [id, new Array(n).fill(null)]))
    cast.frames.forEach((f, i) => {
      for (const s of f.s) {
        const l = lips.get(resolve(s.p))
        if (l && s.s != null) l[i] = l[i] == null ? s.s : Math.max(l[i]!, s.s)
      }
    })
    const step = cast.voiceStep ?? 400
    const voices = new Map<number, (number | null)[]>()
    let off = 0
    for (const v of cast.voices ?? []) {
      // (voices of people never seen talking count as somebody else's for everyone here)
      const id = v.p < 0 ? --off : resolve(v.p), had = voices.get(id)
      voices.set(id, had ? had.map((x, k) => (x == null ? v.like[k] : v.like[k] == null ? x : Math.max(x, v.like[k]!))) : v.like)
    }
    const at = (like: (number | null)[], t: number): number | null => {
      const x = (t - cast.startMs) / step, k = Math.floor(x), a = like[k], b = like[k + 1]
      if (a == null || b == null) return a ?? b ?? null
      return a + (b - a) * (x - k)
    }
    for (let i = 0; i < n; i++) {
      if ((cast.voice[i] ?? 1) < SILENT) continue
      const heard = new Map<number, number>()
      for (const [id, like] of voices) { const v = at(like, cast.frames[i].t); if (v != null) heard.set(id, v) }
      const best = Math.max(-1, ...heard.values())
      for (const id of ids) {
        if (!kinds.get(id)![i]) continue
        const l = lips.get(id)![i]
        const byLips = l == null ? 0 : clamp(l * 1.2, -2.5, 3)
        let byVoice = 0
        if (heard.has(id)) byVoice = clamp((heard.get(id)! - SAME_VOICE) * 12, -3, 3)
        // Their voice isn't known, but the one heard is somebody else's
        else if (best > SAME_VOICE + 0.1) byVoice = -2
        evidence.get(id)![i] = byLips + byVoice
      }
    }
  } else {
    // A reading without talking scores (an old one): mouth movement with sound
    for (const id of ids) { const t = fallback.get(id)!, e = evidence.get(id)!; for (let i = 0; i < n; i++) if (kinds.get(id)![i] === 'f') e[i] = (cast.voice[i] ?? 0) < SILENT ? 0 : t[i] * 8 - 1.2 }
  }

  // The most likely story of each shot (Viterbi over: nobody here, or one of the people here)
  const who = new Array<number | null>(n).fill(null)
  const dt = 1 / cast.fps
  for (const [a, b] of shots) {
    const here = ids.filter((id) => { const k = kinds.get(id)!; for (let i = a; i <= b; i++) if (k[i]) return true; return false })
    const states: (number | null)[] = [null, ...here]
    let score = states.map(() => 0)
    const back: number[][] = []
    for (let i = a; i <= b; i++) {
      let top = 0
      for (let s = 1; s < states.length; s++) if (score[s] > score[top]) top = s
      const from: number[] = []
      score = states.map((id, s) => {
        const stay = score[s], change = score[top] - CHANGE
        from.push(stay >= change || i === a ? s : top)
        // (somebody out of sight for a moment keeps their turn, but can't take one)
        const e = id == null ? 0 : kinds.get(id)![i] ? evidence.get(id)![i] : -1
        return (i === a ? 0 : Math.max(stay, change)) + e * dt
      })
      back.push(from)
    }
    let s = score.indexOf(Math.max(...score))
    for (let i = b; i >= a; i--) { who[i] = states[s]; s = back[i - a][s] }
  }
  return { who, evidence, known }
}

export interface Turn { who: number | null; from: number; to: number }

/** The stretch [a, b] as turns: each a talker's (or nobody's) from their first word to the next one's */
export function turnsIn(who: (number | null)[], a: number, b: number): Turn[] {
  const out: Turn[] = []
  for (let i = a; i <= b; i++) {
    const last = out[out.length - 1]
    if (last && last.who === who[i]) last.to = i
    else out.push({ who: who[i], from: i, to: i })
  }
  return out
}
