/**
 * Spec 015 T010 (FR-01): what this device can do, decided once when a file is picked and saved with the
 * upload (videos.device_probe). The server's switches (DEVICE_TASKS) decide on top: a task runs only when
 * both say yes.
 *
 * Pure over an injected navigator-like object (the tests fake it); `probeDevice()` with no argument reads
 * the real `navigator` / `globalThis`. Never throws: anything unknown counts as "can't".
 *
 * Rules (plan section 3.3):
 * - the sound copy (D1) needs no decoding: on everywhere, also on data saver and a low battery (it saves the
 *   user's own data);
 * - data saver, a low battery not charging, or ≤ 2 GB of memory → sound only;
 * - the fingerprint (D5): everywhere else, phones included;
 * - frame work (faces, cuts, silence, thumbs) needs WebCodecs, a known ≥ 4 GB of memory and not a phone;
 * - the 1080p copy (D6) also needs a hardware H.264 encoder.
 */
import type { DeviceProbe, DeviceTask } from './types'

type Supported = Promise<{ supported?: boolean }>
/** The parts of `navigator` (and the WebCodecs globals) the probe reads */
export interface ProbeEnv {
  userAgent: string
  maxTouchPoints?: number
  deviceMemory?: number
  hardwareConcurrency?: number
  connection?: { saveData?: boolean }
  getBattery?: () => Promise<{ level: number; charging: boolean }>
  VideoDecoder?: { isConfigSupported(config: { codec: string; codedWidth: number; codedHeight: number }): Supported }
  VideoEncoder?: { isConfigSupported(config: { codec: string; width: number; height: number; bitrate: number; framerate: number; hardwareAcceleration?: string }): Supported }
}

/** Below this much memory (GB), only the sound copy */
const LOW_MEMORY_GB = 2
/** Frame work needs at least this much (GB), known */
const FRAME_MEMORY_GB = 4
/** A battery below this and not charging counts as battery saver */
const LOW_BATTERY = 0.2
/** A capability check that hasn't answered in this long counts as "no" */
const CHECK_MS = 1500

function browserOf(ua: string): DeviceProbe['browser'] {
  if (/Edg(e|A|iOS)?\//.test(ua)) return 'edge'
  if (/Firefox\/|FxiOS\//.test(ua)) return 'firefox'
  if (/Chrome\/|CriOS\//.test(ua)) return 'chrome'
  if (/Safari\//.test(ua) && /Version\//.test(ua)) return 'safari'
  return 'other'
}
const phoneOf = (ua: string) => /iPhone|iPod|Android.+Mobile|Windows Phone/i.test(ua)

function within<T>(p: Promise<T> | undefined, ms: number, fallback: T): Promise<T> {
  if (!p) return Promise.resolve(fallback)
  return new Promise(resolve => {
    const t = setTimeout(() => resolve(fallback), ms)
    p.then(v => { clearTimeout(t); resolve(v) }, () => { clearTimeout(t); resolve(fallback) })
  })
}
async function supported(check: (() => Supported) | null, ms: number): Promise<boolean> {
  if (!check) return false
  let p: Supported
  try { p = check() } catch { return false }
  return (await within(p, ms, { supported: false }))?.supported === true
}

/** The tasks this device may run, from what was found (pure) */
export function decideTasks(p: Omit<DeviceProbe, 'version' | 'tasks'>): Record<DeviceTask, boolean> {
  const soundOnly = p.saveData || p.batterySaver === true || (p.memoryGb != null && p.memoryGb <= LOW_MEMORY_GB)
  const frames = !soundOnly && p.webcodecs && !p.isPhone && p.memoryGb != null && p.memoryGb >= FRAME_MEMORY_GB
  return {
    sound: true,
    faces: frames,
    cuts: frames,
    silence: frames,
    thumbs: frames,
    fingerprint: !soundOnly,
    copy: frames && p.h264Encode,
  }
}

function realEnv(): ProbeEnv {
  const n = (typeof navigator !== 'undefined' ? navigator : {}) as Partial<ProbeEnv> & { userAgent?: string }
  const g = globalThis as unknown as Pick<ProbeEnv, 'VideoDecoder' | 'VideoEncoder'>
  return {
    userAgent: n.userAgent ?? '',
    maxTouchPoints: n.maxTouchPoints,
    deviceMemory: n.deviceMemory,
    hardwareConcurrency: n.hardwareConcurrency,
    connection: n.connection,
    getBattery: typeof n.getBattery === 'function' ? n.getBattery.bind(n) : undefined,
    VideoDecoder: g.VideoDecoder,
    VideoEncoder: g.VideoEncoder,
  }
}

export async function probeDevice(env: ProbeEnv = realEnv(), opts: { timeoutMs?: number } = {}): Promise<DeviceProbe> {
  const ms = opts.timeoutMs ?? CHECK_MS
  const ua = env.userAgent ?? ''
  const webcodecs = !!env.VideoDecoder && typeof env.VideoDecoder.isConfigSupported === 'function'
  const dec = webcodecs ? env.VideoDecoder! : null
  const enc = env.VideoEncoder && typeof env.VideoEncoder.isConfigSupported === 'function' ? env.VideoEncoder : null
  const [hevcDecode, h264Encode, batt] = await Promise.all([
    supported(dec ? () => dec.isConfigSupported({ codec: 'hvc1.1.6.L93.B0', codedWidth: 1920, codedHeight: 1080 }) : null, ms),
    supported(enc ? () => enc.isConfigSupported({ codec: 'avc1.640028', width: 1920, height: 1080, bitrate: 8_000_000, framerate: 30, hardwareAcceleration: 'prefer-hardware' }) : null, ms),
    (() => { try { return within(env.getBattery?.(), ms, null) } catch { return Promise.resolve(null) } })(),
  ])
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null)
  const found: Omit<DeviceProbe, 'version' | 'tasks'> = {
    browser: browserOf(ua),
    isPhone: phoneOf(ua),
    webcodecs,
    hevcDecode,
    h264Encode,
    memoryGb: num(env.deviceMemory),
    cores: num(env.hardwareConcurrency),
    saveData: env.connection?.saveData === true,
    batterySaver: batt && typeof batt.level === 'number' ? batt.level < LOW_BATTERY && !batt.charging : null,
  }
  return { version: 1, ...found, tasks: decideTasks(found) }
}
