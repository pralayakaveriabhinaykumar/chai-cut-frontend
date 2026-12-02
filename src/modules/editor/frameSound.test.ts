import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mainSlotSound, mainAudioVolume, defaultFrame, withoutMainSlot } from './frames'
import type { FrameSettings } from '@/lib/shared/types'

const frame = (f: Partial<FrameSettings>) => ({ ...defaultFrame('frame_screen_face'), main_volumes: {}, main_mutes: {}, ...f }) as FrameSettings
const heard = (f: FrameSettings, slot: number) => !mainSlotSound(f, slot).muted

test('Screen + face cam with the same video in the Screen (as saved on live, 2026-11-29) is heard from the face circle', () => {
  const f = frame({ main_slots: [0, 1], main_mutes: { '0': true }, main_volumes: { '0': 1 }, main_muted: false, main_volume: 1 })
  assert.equal(heard(f, 0), false)
  assert.equal(heard(f, 1), true)
  assert.equal(mainAudioVolume(f), 1)
})

test('the template starts with the main video in the face circle, heard', () => {
  const f = defaultFrame('frame_screen_face')
  assert.deepEqual(f.main_slots, [1])
  assert.equal(mainAudioVolume(f), 1)
})

test('unchanged: one slot, no settings — heard; the frame muted — quiet', () => {
  assert.equal(mainAudioVolume(frame({ main_slots: [0] })), 1)
  assert.equal(mainAudioVolume(frame({ main_slots: [0], main_muted: true })), 0)
})

test('unchanged: a second slot added later starts muted, the first keeps the sound', () => {
  const f = frame({ main_slots: [0, 1], main_mutes: { '1': true } })
  assert.equal(heard(f, 0), true)
  assert.equal(heard(f, 1), false)
  assert.equal(mainAudioVolume(f), 1)
})

test('unchanged: a slot turned on by hand keeps the others as they were', () => {
  // first slot heard by its own setting: the other (no setting) stays muted
  const a = frame({ main_slots: [0, 1], main_mutes: { '0': false } })
  assert.equal(heard(a, 1), false)
  // second slot unmuted by hand: both heard
  const b = frame({ main_slots: [0, 1], main_mutes: { '1': false } })
  assert.equal(heard(b, 0), true)
  assert.equal(heard(b, 1), true)
})

test('unchanged: every slot muted by hand, or the frame muted, stays quiet', () => {
  assert.equal(mainAudioVolume(frame({ main_slots: [0, 1], main_mutes: { '0': true, '1': true } })), 0)
  assert.equal(mainAudioVolume(frame({ main_slots: [0, 1], main_mutes: { '0': true }, main_muted: true })), 0)
})

test('the slot that takes the frame setting also takes its volume', () => {
  const f = frame({ main_slots: [0, 1], main_mutes: { '0': true }, main_volume: 0.4 })
  assert.equal(mainSlotSound(f, 1).volume, 0.4)
  assert.equal(mainAudioVolume(f), 0.4)
})

test('taking the heard copy out: the copy left takes its sound', () => {
  // slot 0 heard (no setting), slot 1 added later (muted as the same sound); slot 0 taken out
  const f = frame({ main_slots: [0, 1], main_mutes: { '1': true }, main_volume: 0.7 })
  const g = { ...f, ...withoutMainSlot(f, 0) } as FrameSettings
  assert.deepEqual(g.main_slots, [1])
  assert.equal(heard(g, 1), true)
  assert.equal(mainAudioVolume(g), 0.7)
})

test('taking a muted copy out, or one when another is heard, changes no sound', () => {
  const f = frame({ main_slots: [0, 1], main_mutes: { '1': true } })
  assert.deepEqual(withoutMainSlot(f, 1), { main_slots: [0] })
  const both = frame({ main_slots: [0, 1], main_mutes: { '1': false } })
  assert.deepEqual(withoutMainSlot(both, 0), { main_slots: [1] })
  // a frame muted by hand stays quiet
  const quiet = frame({ main_slots: [0, 1], main_mutes: { '1': true }, main_muted: true })
  assert.deepEqual(withoutMainSlot(quiet, 0), { main_slots: [1] })
})
