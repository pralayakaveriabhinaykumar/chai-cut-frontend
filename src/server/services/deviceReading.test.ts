/** Sub-edit's device reading: the server's checks before it trusts one (deviceReading.ts checkReading) */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkReading, DEVICE_READER, hasPeople, maySend } from './deviceReading'

const clip = { start_ms: 10_000, end_ms: 20_000 }

function reading(): any {
  const frames = Array.from({ length: 120 }, (_, i) => ({
    t: 10_000 + (i * 1000) / 12,
    s: [{ p: 0, x: 0.4, y: 0.2, w: 0.2, h: 0.3, m: 0.1, k: 'f', q: 120.5, a: 0.4, v: 0.2, s: 1.2, yw: 3.5, sm: 1.1, mw: 0.4 }],
    n: 1, hp: [[0.5, 0.6, 0.3, -9, -9, -9, -9, -9]], ac: [0.5, 0.4, 0.1],
  }))
  return {
    version: 2, reader: { kind: 'device', version: DEVICE_READER, portOf: 'x', groups: [] },
    fps: 12, width: 1920, height: 1080, startMs: 10_000, endMs: 20_000,
    cuts: [12_000], picture: null, voice: frames.map(() => 0.5),
    people: [{ id: 0, thumb: null, seenMs: 9000, alive: true, bestMs: 15_000, bestBox: [0.4, 0.2, 0.2, 0.3] }],
    frames, voices: [{ p: 0, like: [0.9, null, 0.8] }], voiceStep: 400, crowd: [[10_000, 0, 0, 0.1, 0, 0]],
  }
}

test('a whole, honest reading of the clip passes', () => {
  assert.equal(checkReading(reading(), clip), null)
  assert.equal(hasPeople(reading()), true)
})

test('readings that are not this clip’s, or not this reader’s, are refused', () => {
  const r = reading(); r.startMs = 0; r.endMs = 10_000
  assert.match(checkReading(r, clip)!, /another part/)
  const old = reading(); old.reader.version = 1
  assert.match(checkReading(old, clip)!, /not the one/)
  const server = reading(); server.reader.kind = 'server'
  assert.match(checkReading(server, clip)!, /not the one/)
  assert.ok(checkReading(null, clip))
  assert.ok(checkReading({ ...reading(), version: 3 }, clip))
})

test('broken or impossible numbers are refused', () => {
  const cases: Array<[string, (r: any) => void]> = [
    ['a sighting’s box', r => { r.frames[5].s[0].x = Number.NaN }],
    ['a sighting', r => { r.frames[5].s[0].p = 7 }],
    ['a frame’s time', r => { r.frames[6].t = r.frames[5].t - 50 }],
    ['the frames don’t cover the clip', r => { r.frames = r.frames.slice(0, 40); r.voice = r.voice.slice(0, 40) }],
    ['loudness', r => { r.voice[3] = 2 }],
    ['a voice', r => { r.voices[0].like[0] = 5 }],
    ['cuts', r => { r.cuts.push(99_000_000) }],
    ['a frame’s arms', r => { r.frames[0].hp = [[1, 2]] }],
    ['a text line', r => { r.frames[0].tx = [[0.1, 0.1, 0.2, 0.05, 0.9]]; r.frames[0].ts = ['x'.repeat(5000)] }],
    ['a person’s box', r => { r.people[0].bestBox = [0, 0, 'x', 1] }],
    ['people out of order', r => { r.people[0].id = 0; r.people.push({ ...r.people[0], id: 5 }) }],
  ]
  for (const [why, spoil] of cases) {
    const r = reading()
    spoil(r)
    assert.equal(checkReading(r, clip), why, why)
  }
})

test('nobody real in a reading: no people (still pictures and glimpses don’t count)', () => {
  const r = reading(); r.people[0].alive = false
  assert.equal(hasPeople(r), false)
  const g = reading(); g.people[0].seenMs = 400
  assert.equal(hasPeople(g), false)
})

test('one person can send at most 30 readings in ten minutes', () => {
  const t = 1_000_000
  for (let i = 0; i < 30; i++) assert.equal(maySend('u-test', t + i), true)
  assert.equal(maySend('u-test', t + 31), false)
  assert.equal(maySend('u-test', t + 11 * 60_000), true)
})

test('who reads on their device: everyone with SUBEDIT_READER=device, else only the accounts named', async () => {
  const { readsOnDevice } = await import('./deviceReading')
  assert.equal(readsOnDevice('a@x.com', {}), false)
  assert.equal(readsOnDevice('a@x.com', { SUBEDIT_READER: 'device' }), true)
  assert.equal(readsOnDevice('Developer@ShortcutApp.in', { SUBEDIT_READER_USERS: 'developer@shortcutapp.in, b@x.com' }), true)
  assert.equal(readsOnDevice('c@x.com', { SUBEDIT_READER_USERS: 'developer@shortcutapp.in' }), false)
  assert.equal(readsOnDevice(null, { SUBEDIT_READER_USERS: 'developer@shortcutapp.in' }), false)
})
