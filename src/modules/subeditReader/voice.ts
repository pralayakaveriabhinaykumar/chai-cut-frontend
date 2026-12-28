/**
 * Sub-edit's reader on the device, stage 4: whose voice it is (backend subedit_reader/voice.py, itself VoiceID.swift
 * and SceneReader's Grouped.voices). WeSpeaker turns 1.6 s of sound into 256 numbers alike for one person's voice;
 * each person's voice is learned from the moments their lips were sure, and recognised everywhere else.
 */
import type { Runner } from './faces'
import { fbank } from './soundFeatures'
import type { Piece } from './tracker'

export const STEP = 400
const WINDOW_MS = 1600, FRAMES = 160, BANDS = 80

const unit = (v: Float32Array) => {
  let n = 0
  for (let i = 0; i < v.length; i++) n += v[i] * v[i]
  const d = Math.max(1e-6, Math.sqrt(n))
  return Float32Array.from(v, x => x / d)
}
const alike = (a: Float32Array, b: Float32Array) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s }
const sum = (v: Float32Array[]) => { const m = new Float32Array(v[0].length); for (const x of v) for (let i = 0; i < m.length; i++) m[i] += x[i]; return m }
const average = (v: Float32Array[]) => unit(sum(v))

export class VoiceID {
  constructor(private model: Runner, private input = 'feats') {}

  /** The voice around each 0.4 s of the sound (null where it's mostly silence) */
  async prints(samples: Float32Array, loudness: Float64Array): Promise<Array<Float32Array | null>> {
    const fb = fbank(samples)
    const n = fb.length
    const count = Math.trunc(((samples.length / 16000) * 1000) / STEP) + 1
    if (n < 40) return new Array(count).fill(null)
    const out: Array<Float32Array | null> = []
    for (let i = 0; i < count; i++) {
      const mid = i * STEP
      const a = Math.max(0, Math.trunc((mid - WINDOW_MS / 2) / 20)), b = Math.min(loudness.length, Math.trunc((mid + WINDOW_MS / 2) / 20))
      let loud = 0
      if (a < b) { for (let k = a; k < b; k++) if (loudness[k] > 0.2) loud++; loud /= b - a }
      if (loud < 0.4) { out.push(null); continue }
      const frm = Math.max(0, Math.min(n - FRAMES, Math.trunc((mid - WINDOW_MS / 2) / 10)))
      // (the mean of each band taken out, as the model was trained; a clip shorter than the window repeats)
      const x = new Float32Array(FRAMES * BANDS)
      const mean = new Float32Array(BANDS)
      for (let r = 0; r < FRAMES; r++) { const row = fb[(frm + r) % n]; for (let c = 0; c < BANDS; c++) mean[c] += row[c] }
      for (let c = 0; c < BANDS; c++) mean[c] /= FRAMES
      for (let r = 0; r < FRAMES; r++) { const row = fb[(frm + r) % n]; for (let c = 0; c < BANDS; c++) x[r * BANDS + c] = row[c] - mean[c] }
      const v = Object.values(await this.model.run({ [this.input]: { data: x, dims: [1, FRAMES, BANDS] } }))[0].data
      out.push(unit(Float32Array.from(v)))
    }
    return out
  }
}

/** The moments grouped by voice (average linkage; biggest first); groups under 3 moments dropped */
export function separate(prints: Array<Float32Array | null>): number[][] {
  const at = prints.map((p, i) => (p ? i : -1)).filter(i => i >= 0)
  if (!at.length) return []
  const groups: number[][] = []
  for (const i of at) {
    const g = groups[groups.length - 1]
    if (g && g.length < 4 && g[g.length - 1] === i - 1 && alike(average(g.map(j => prints[j]!)), prints[i]!) > 0.6) g.push(i)
    else groups.push([i])
  }
  const sums = groups.map(g => sum(g.map(j => prints[j]!)))
  const n = groups.length
  const pair = (i: number, j: number) => alike(sums[i], sums[j]) / (groups[i].length * groups[j].length)
  const like = new Map<string, number>()
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) like.set(`${i},${j}`, pair(i, j))
  const here = groups.map((_, i) => i)
  while (here.length > 1) {
    let best: [number, number, number] = [-1, -1, 0.38]
    for (let x = 0; x < here.length; x++) for (const j of here.slice(x + 1)) {
      const v = like.get(`${here[x]},${j}`)!
      if (v > best[2]) best = [here[x], j, v]
    }
    if (best[0] < 0) break
    const [i, j] = best
    groups[i] = groups[i].concat(groups[j])
    const s = sums[i]; for (let k = 0; k < s.length; k++) s[k] += sums[j][k]
    groups[j] = []
    here.splice(here.indexOf(j), 1)
    for (const k of here) if (k !== i) like.set(`${Math.min(i, k)},${Math.max(i, k)}`, pair(i, k))
  }
  return groups.filter(g => g.length >= 3).sort((a, b) => b.length - a.length)
}

const r2 = (x: number) => (x >= 0 ? Math.floor(x * 100 + 0.5) : -Math.floor(-x * 100 + 0.5)) / 100

/** Whose each voice in the clip is, then how alike the voice heard is to it at every step (Grouped.voices).
 * A voice nobody's lips go with (a narrator, a question from off camera) is person −1. */
export function voices(pieces: Piece[], personOf: Map<number, number>, prints: Array<Float32Array | null>): Array<{ p: number; like: Array<number | null> }> {
  const half = Math.trunc(STEP / 2 / 40)
  const byPerson = new Map<number, Piece[]>()
  for (const p of pieces) if (p.talk.size && personOf.has(p.id)) {
    const who = personOf.get(p.id)!
    if (!byPerson.has(who)) byPerson.set(who, [])
    byPerson.get(who)!.push(p)
  }
  const lips = new Map<number, Array<number | null>>()
  for (const [who, ps] of byPerson) {
    const t = new Map<number, number>()
    for (const p of ps) for (const [k, v] of p.talk) t.set(k, t.has(k) ? Math.max(t.get(k)!, v) : v)
    const row: Array<number | null> = []
    for (let i = 0; i < prints.length; i++) {
      const mid = Math.trunc((i * STEP) / 40)
      const v: number[] = []
      for (let k = mid - half; k <= mid + half; k++) if (t.has(k)) v.push(t.get(k)!)
      row.push(v.length > half ? Math.min(2.5, Math.max(-2, v.reduce((a, b) => a + b, 0) / v.length)) : null)
    }
    lips.set(who, row)
  }
  const fit = (p: number, at: number[]): [number, number] => {
    let total = 0, n = 0
    for (const i of at) {
      const mine = lips.get(p)![i]
      if (mine == null) continue
      const others: number[] = []
      for (const [q, l] of lips) if (q !== p && l[i] != null) others.push(l[i]!)
      const other = others.length ? Math.max(...others) : null
      total += other != null ? mine - Math.max(-1, other) : mine * 0.6
      n++
    }
    return [n > 0 ? total / n : -9, n]
  }
  const owned = new Map<number, Float32Array[]>()
  const strangers: Float32Array[] = []
  const people = [...lips.keys()].sort((a, b) => a - b)
  for (const g of separate(prints)) {
    const ranked: Array<[number, number, number]> = []
    for (const p of people) {
      const [score, seen] = fit(p, g)
      if (seen >= 3 && seen >= g.length * 0.15) ranked.push([p, score, seen])
    }
    let best: [number, number, number] | null = null
    for (const r of ranked) if (!best || best[1] * Math.min(best[2], 20) < r[1] * Math.min(r[2], 20)) best = r
    const mine = g.map(i => prints[i]!)
    if (best && best[1] > 0.5) {
      if (!owned.has(best[0])) owned.set(best[0], [])
      owned.get(best[0])!.push(...mine)
      continue
    }
    const someones = [...lips.values()].some(l => g.filter(i => (l[i] != null ? l[i]! : -1) > 0.5).length * 4 >= g.length)
    if (g.length >= 5 && !someones) strangers.push(average(mine))
  }
  const known: Array<[number, Float32Array]> = [...owned.keys()].sort((a, b) => a - b).filter(p => owned.get(p)!.length >= 4).map(p => [p, average(owned.get(p)!)])
  for (const v of strangers) known.push([-1, v])
  return known.map(([p, v]) => ({ p, like: prints.map(q => (q == null ? null : r2(alike(q, v)))) }))
}
