import { test } from 'node:test'
import assert from 'node:assert/strict'
import { probeDevice, decideTasks, type ProbeEnv } from './probe'

// Spec 015 T010: what this device may do, from a faked navigator (no browser needed).
//   npx tsx --test src/modules/device/probe.test.ts

const UA = {
  chromeMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  edgeWin: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  iphoneSafari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  iphoneChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
  android: 'Mozilla/5.0 (Linux; Android 13; SM-A045F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  firefoxLinux: 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
  safariMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
}
const codecs = (ok: { hevc?: boolean; h264?: boolean } = {}) => ({
  VideoDecoder: { isConfigSupported: async (c: { codec: string }) => ({ supported: c.codec.startsWith('hvc1') ? ok.hevc !== false : true }) },
  VideoEncoder: { isConfigSupported: async () => ({ supported: ok.h264 !== false }) },
})
const battery = (level: number, charging: boolean) => ({ getBattery: async () => ({ level, charging }) })

test('Chrome laptop: sound, faces, cuts, silence, thumbs, fingerprint', async () => {
  const p = await probeDevice({ userAgent: UA.chromeMac, deviceMemory: 8, hardwareConcurrency: 10, ...codecs(), ...battery(0.9, true) })
  assert.equal(p.version, 1)
  assert.equal(p.browser, 'chrome')
  assert.equal(p.isPhone, false)
  assert.equal(p.webcodecs, true)
  assert.equal(p.hevcDecode, true)
  assert.equal(p.h264Encode, true)
  assert.equal(p.memoryGb, 8)
  assert.equal(p.cores, 10)
  assert.equal(p.saveData, false)
  assert.equal(p.batterySaver, false)
  assert.deepEqual(p.tasks, { sound: true, faces: true, cuts: true, silence: true, thumbs: true, fingerprint: true, copy: true })
})

test('Edge on Windows is told apart from Chrome', async () => {
  const p = await probeDevice({ userAgent: UA.edgeWin, deviceMemory: 8, ...codecs() })
  assert.equal(p.browser, 'edge')
  assert.equal(p.tasks.faces, true)
})

test('iPhone Safari: sound (and the fingerprint), no frame work', async () => {
  // (Safari has no deviceMemory: unknown memory never turns on the frame tasks)
  const p = await probeDevice({ userAgent: UA.iphoneSafari, maxTouchPoints: 5, hardwareConcurrency: 6, ...codecs() })
  assert.equal(p.browser, 'safari')
  assert.equal(p.isPhone, true)
  assert.equal(p.memoryGb, null)
  assert.equal(p.batterySaver, null)
  assert.equal(p.tasks.sound, true)
  assert.equal(p.tasks.fingerprint, true)
  for (const t of ['faces', 'cuts', 'silence', 'thumbs', 'copy'] as const) assert.equal(p.tasks[t], false, t)
})

test('Chrome on iPhone is a phone too (CriOS)', async () => {
  const p = await probeDevice({ userAgent: UA.iphoneChrome })
  assert.equal(p.browser, 'chrome')
  assert.equal(p.isPhone, true)
  assert.equal(p.tasks.faces, false)
})

test('low-memory Android: sound only', async () => {
  const p = await probeDevice({ userAgent: UA.android, deviceMemory: 2, hardwareConcurrency: 8, ...codecs() })
  assert.equal(p.isPhone, true)
  assert.deepEqual(p.tasks, { sound: true, faces: false, cuts: false, silence: false, thumbs: false, fingerprint: false, copy: false })
})

test('no WebCodecs: the sound copy is still on (it needs no decoding)', async () => {
  const p = await probeDevice({ userAgent: UA.firefoxLinux, deviceMemory: 8, hardwareConcurrency: 8 })
  assert.equal(p.browser, 'firefox')
  assert.equal(p.webcodecs, false)
  assert.equal(p.hevcDecode, false)
  assert.equal(p.h264Encode, false)
  assert.equal(p.tasks.sound, true)
  assert.equal(p.tasks.fingerprint, true)
  assert.equal(p.tasks.faces, false)
  assert.equal(p.tasks.copy, false)
})

test('data saver: sound only (the copy saves data too)', async () => {
  const p = await probeDevice({ userAgent: UA.chromeMac, deviceMemory: 8, connection: { saveData: true }, ...codecs() })
  assert.equal(p.saveData, true)
  assert.deepEqual(p.tasks, { sound: true, faces: false, cuts: false, silence: false, thumbs: false, fingerprint: false, copy: false })
})

test('battery low and not charging: sound only', async () => {
  const p = await probeDevice({ userAgent: UA.chromeMac, deviceMemory: 8, ...codecs(), ...battery(0.1, false) })
  assert.equal(p.batterySaver, true)
  assert.deepEqual(p.tasks, { sound: true, faces: false, cuts: false, silence: false, thumbs: false, fingerprint: false, copy: false })
})

test('battery low but charging: not battery saver', async () => {
  const p = await probeDevice({ userAgent: UA.chromeMac, deviceMemory: 8, ...codecs(), ...battery(0.1, true) })
  assert.equal(p.batterySaver, false)
  assert.equal(p.tasks.faces, true)
})

test('no H.264 encoder: everything but the 1080p copy', async () => {
  const p = await probeDevice({ userAgent: UA.chromeMac, deviceMemory: 8, ...codecs({ h264: false }) })
  assert.equal(p.tasks.faces, true)
  assert.equal(p.tasks.copy, false)
})

test('a codec check that throws or hangs counts as not supported, and the probe still answers', async () => {
  const env: ProbeEnv = {
    userAgent: UA.chromeMac, deviceMemory: 8,
    VideoDecoder: { isConfigSupported: () => new Promise(() => {}) },
    VideoEncoder: { isConfigSupported: async () => { throw new Error('boom') } },
    getBattery: () => new Promise(() => {}),
  }
  const p = await probeDevice(env, { timeoutMs: 30 })
  assert.equal(p.webcodecs, true)
  assert.equal(p.hevcDecode, false)
  assert.equal(p.h264Encode, false)
  assert.equal(p.batterySaver, null)
  assert.equal(p.tasks.sound, true)
})

test('Safari on a Mac: memory unknown → no frame work', async () => {
  const p = await probeDevice({ userAgent: UA.safariMac, ...codecs() })
  assert.equal(p.browser, 'safari')
  assert.equal(p.isPhone, false)
  assert.equal(p.tasks.faces, false)
  assert.equal(p.tasks.sound, true)
})

test('nothing known at all (no navigator): sound only is never refused', async () => {
  const p = await probeDevice({ userAgent: '' })
  assert.equal(p.browser, 'other')
  assert.equal(p.tasks.sound, true)
})

test('decideTasks is pure: the same input, the same answer', () => {
  const base = { browser: 'chrome' as const, isPhone: false, webcodecs: true, hevcDecode: true, h264Encode: true, memoryGb: 4, cores: 4, saveData: false, batterySaver: false }
  assert.deepEqual(decideTasks(base), decideTasks({ ...base }))
  assert.equal(decideTasks(base).faces, true)
  assert.equal(decideTasks({ ...base, memoryGb: 3 }).faces, false)
})
