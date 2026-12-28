/**
 * Spec 015 device engine: the shared types. Stage 2 (sound first) and stage 4 (faces, cuts, silence,
 * thumbnails, fingerprint) both use them; the server checks every result (never trusted for billing).
 */
export type DeviceTask = 'sound' | 'faces' | 'cuts' | 'silence' | 'thumbs' | 'fingerprint' | 'copy'

export const DEVICE_TASKS: readonly DeviceTask[] = ['sound', 'faces', 'cuts', 'silence', 'thumbs', 'fingerprint', 'copy']

/** What this device can do (src/modules/device/probe.ts), saved with the upload as videos.device_probe */
export interface DeviceProbe {
  version: 1
  browser: 'chrome' | 'safari' | 'firefox' | 'edge' | 'other'
  isPhone: boolean
  webcodecs: boolean       // VideoDecoder exists
  hevcDecode: boolean      // VideoDecoder.isConfigSupported for HEVC
  h264Encode: boolean      // VideoEncoder.isConfigSupported for H.264 1080p
  memoryGb: number | null  // navigator.deviceMemory
  cores: number | null     // navigator.hardwareConcurrency
  saveData: boolean
  batterySaver: boolean | null  // battery low and not charging; null = unknown
  tasks: Record<DeviceTask, boolean>  // allowed by the device (the server's switches decide on top)
}

/** POST /api/videos/[videoId]/device-results body (stage 4) */
export interface DeviceResult<T = unknown> { task: DeviceTask; version: number; data: T }

/** Result data formats. Times are milliseconds from the file's own timestamps; boxes are 0–1 of the frame. */
export interface FacesData { fps: number; frames: Array<{ t_ms: number; boxes: Array<{ x: number; y: number; w: number; h: number; score: number }> }> }
export interface CutsData { cuts_ms: number[] }
export interface SilenceData { silences: Array<{ start_ms: number; end_ms: number }> }
export interface FingerprintData { hash: string; size: number; duration_ms: number }
