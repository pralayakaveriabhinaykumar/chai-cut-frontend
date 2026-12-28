/**
 * Sub-edit's reader on the device: can this device read a clip? (owner's decision 28 Dec 2026: the reader runs on
 * the device only; a device that can't gets a plain message, never a server reading). Needs: a Web Worker,
 * WebAssembly, WebCodecs able to decode the editing copy (H.264), WebGL2 with float targets (the picture step),
 * a known 4 GB of memory or more where the browser says, not a phone, not data saver. Never throws.
 */

export type CantRead = 'phone' | 'old-browser' | 'video' | 'graphics' | 'memory' | 'data-saver'

export interface ProbeEnv {
  userAgent: string
  mobile?: boolean                       // navigator.userAgentData.mobile, where there is one
  maxTouchPoints?: number
  deviceMemory?: number
  saveData?: boolean
  hasWorker: boolean
  hasWasm: boolean
  decoderSupports?: (codec: string, w: number, h: number) => Promise<boolean>
  webgl2Float?: () => boolean
}

export function realEnv(): ProbeEnv {
  const nav = (typeof navigator !== 'undefined' ? navigator : {}) as Navigator & { userAgentData?: { mobile?: boolean }; deviceMemory?: number; connection?: { saveData?: boolean } }
  return {
    userAgent: nav.userAgent ?? '',
    mobile: nav.userAgentData?.mobile,
    maxTouchPoints: nav.maxTouchPoints,
    deviceMemory: nav.deviceMemory,
    saveData: nav.connection?.saveData,
    hasWorker: typeof Worker !== 'undefined',
    hasWasm: typeof WebAssembly === 'object',
    decoderSupports: typeof VideoDecoder !== 'undefined'
      ? async (codec, w, h) => !!(await VideoDecoder.isConfigSupported({ codec, codedWidth: w, codedHeight: h }).catch(() => ({ supported: false }))).supported
      : undefined,
    webgl2Float: () => {
      try {
        const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1) : document.createElement('canvas')
        const gl = c.getContext('webgl2') as WebGL2RenderingContext | null
        return !!gl && !!gl.getExtension('EXT_color_buffer_float')
      } catch { return false }
    },
  }
}

const PHONE = /Android.+Mobile|iPhone|iPod|Windows Phone|Mobile Safari/i

/** null when this device can read the clip (codec: the editing copy's, e.g. 'avc1.640028'); else why not */
export async function cantRead(codec: string, width: number, height: number, env: ProbeEnv = realEnv()): Promise<CantRead | null> {
  if (env.mobile === true || PHONE.test(env.userAgent)) return 'phone'
  // (an iPad says it is a Mac: touch points tell it apart)
  if (/Macintosh/.test(env.userAgent) && (env.maxTouchPoints ?? 0) > 1) return 'phone'
  if (!env.hasWorker || !env.hasWasm || !env.decoderSupports) return 'old-browser'
  if (env.saveData) return 'data-saver'
  if (typeof env.deviceMemory === 'number' && env.deviceMemory < 4) return 'memory'
  if (!(await env.decoderSupports(codec, width, height))) return 'video'
  if (!env.webgl2Float?.()) return 'graphics'
  return null
}

/** What the person is told when their device can't read (the Sub-edit button stays, this is shown instead) */
export const CANT_READ_MESSAGE: Record<CantRead, string> = {
  'phone': 'Sub-edit works on a laptop or desktop. Open this clip there to Sub-edit it.',
  'old-browser': 'Sub-edit needs a recent browser. Update Chrome, Edge, Firefox or Safari and try again.',
  'video': 'This browser can’t read this video for Sub-edit. Try Chrome or Edge on a laptop or desktop.',
  'graphics': 'Sub-edit needs graphics support this browser has turned off. Try Chrome or Edge, or turn on hardware acceleration.',
  'memory': 'Sub-edit needs a laptop or desktop with at least 4 GB of memory.',
  'data-saver': 'Sub-edit downloads about 90 MB the first time. Turn off data saver to use it.',
}
