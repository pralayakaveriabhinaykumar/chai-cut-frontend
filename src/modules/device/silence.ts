/**
 * Spec 015 stage 4 (T063): the silences of a video (the editor's Cleanup tool), found on the device
 * from its decoded sound while the upload runs.
 *
 * The same rule as the worker's silence job (worker jobs/silence.ts: FFmpeg silencedetect, -35 dB,
 * 0.6 s): a stretch where every channel stays under -35 dB for at least 0.6 s. Read sample by sample
 * in chunks as the decoder gives them (state is two numbers: memory stays flat), times in ms from the
 * start of the sound. The worker clips them to each clip's stretch (worker lib/deviceResults.ts).
 */
import type { SilenceData } from './types'

/** worker jobs/silence.ts SILENCE_NOISE_DB, SILENCE_MIN_S */
export const SILENCE_NOISE_DB = -35
export const SILENCE_MIN_MS = 600
export const SILENCE_VERSION = 1
const NOISE = 10 ** (SILENCE_NOISE_DB / 20)

export class SilenceScanner {
  /** Samples read so far, and where the current quiet stretch began (−1: not in one) */
  private n = 0
  private quietFrom = -1
  private out: SilenceData['silences'] = []
  constructor(private sampleRate: number) {}

  private ms(sample: number) { return Math.round((sample * 1000) / this.sampleRate) }
  private close(at: number) {
    if (this.quietFrom >= 0 && this.ms(at) - this.ms(this.quietFrom) >= SILENCE_MIN_MS) this.out.push({ start_ms: this.ms(this.quietFrom), end_ms: this.ms(at) })
    this.quietFrom = -1
  }

  /** The next chunk of decoded sound: one Float32Array per channel, all the same length */
  push(channels: Float32Array[]): void {
    const len = channels[0]?.length ?? 0
    for (let i = 0; i < len; i++) {
      let quiet = true
      for (const c of channels) if (Math.abs(c[i]) >= NOISE) { quiet = false; break }
      const at = this.n + i
      if (quiet) { if (this.quietFrom < 0) this.quietFrom = at }
      else if (this.quietFrom >= 0) this.close(at)
    }
    this.n += len
  }

  /** How much sound was read, ms */
  get lengthMs(): number { return this.ms(this.n) }

  /** The silences found (a stretch still quiet at the end runs to the end) */
  result(): SilenceData {
    const out = [...this.out]
    if (this.quietFrom >= 0 && this.ms(this.n) - this.ms(this.quietFrom) >= SILENCE_MIN_MS) out.push({ start_ms: this.ms(this.quietFrom), end_ms: this.ms(this.n) })
    return { silences: out }
  }
}

/** A WebCodecs AudioData chunk into the scanner (copied as 32-bit float per channel; the caller closes it) */
export function pushAudioData(scanner: SilenceScanner, data: AudioData): void {
  const channels: Float32Array[] = []
  for (let c = 0; c < data.numberOfChannels; c++) {
    const plane = new Float32Array(data.numberOfFrames)
    data.copyTo(plane, { planeIndex: c, format: 'f32-planar' })
    channels.push(plane)
  }
  scanner.push(channels)
}
