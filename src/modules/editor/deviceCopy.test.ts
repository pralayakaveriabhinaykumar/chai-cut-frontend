import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deviceCopyAllowed, deviceCopyStore, type DirLike } from './deviceCopy'
import type { DeviceProbe } from '@/modules/device/types'

const VID = '11111111-2222-3333-4444-555555555555'
const probe = (copy: boolean) => ({ tasks: { copy } } as unknown as DeviceProbe)

test('device copy: off unless the device can (probe tasks.copy) AND the switch has this video in its rollout', () => {
  assert.equal(deviceCopyAllowed(null, 'copy:100', VID), false)
  assert.equal(deviceCopyAllowed(probe(false), 'copy:100', VID), false)
  assert.equal(deviceCopyAllowed(probe(true), undefined, VID), false)     // switch unset: today
  assert.equal(deviceCopyAllowed(probe(true), '', VID), false)
  assert.equal(deviceCopyAllowed(probe(true), 'sound:100', VID), false)
  assert.equal(deviceCopyAllowed(probe(true), 'copy:0', VID), false)
  assert.equal(deviceCopyAllowed(probe(true), 'copy:100', VID), true)
})

/** An in-memory stand-in for an OPFS directory */
function fakeDir(): DirLike & { files: Map<string, Blob> } {
  const files = new Map<string, Blob>()
  const dir = {
    files,
    async getFileHandle(name: string, o?: { create?: boolean }) {
      if (!files.has(name) && !o?.create) throw Object.assign(new Error('nf'), { name: 'NotFoundError' })
      if (!files.has(name)) files.set(name, new Blob([]))
      return {
        getFile: async () => files.get(name)!,
        createWritable: async () => {
          const parts: BlobPart[] = []
          return { write: async (b: BlobPart) => { parts.push(b) }, close: async () => { files.set(name, new Blob(parts)) } }
        },
      }
    },
    async removeEntry(name: string) { files.delete(name) },
    async getDirectoryHandle() { return dir },
  }
  return dir as unknown as DirLike & { files: Map<string, Blob> }
}

test('OPFS store: a copy is kept under videoId:start:end:height and found again; others are not', async () => {
  const dir = fakeDir()
  const store = deviceCopyStore(async () => dir)
  assert.equal(await store.get(VID, 0, 60_000, 1080), null)
  await store.put(VID, 0, 60_000, 1080, new Blob(['abc'], { type: 'video/mp4' }))
  const got = await store.get(VID, 0, 60_000, 1080)
  assert.ok(got)
  assert.equal(await got!.text(), 'abc')
  assert.equal(await store.get(VID, 0, 60_000, 720), null)
  assert.equal(await store.get(VID, 60_000, 120_000, 1080), null)
  assert.ok([...dir.files.keys()].every(k => !/[:/\\]/.test(k)))
})

test('OPFS store: an empty (half-written) file counts as none; remove deletes it', async () => {
  const dir = fakeDir()
  const store = deviceCopyStore(async () => dir)
  await (await dir.getFileHandle('x', { create: true }))
  await store.put(VID, 0, 60_000, 1080, new Blob([]))
  assert.equal(await store.get(VID, 0, 60_000, 1080), null)
  await store.put(VID, 0, 60_000, 1080, new Blob(['z']))
  await store.remove(VID, 0, 60_000, 1080)
  assert.equal(await store.get(VID, 0, 60_000, 1080), null)
})

test('OPFS store: no browser storage (old browser, private mode) → none, never throws', async () => {
  const store = deviceCopyStore(async () => { throw new Error('no OPFS') })
  assert.equal(await store.get(VID, 0, 60_000, 1080), null)
  await store.put(VID, 0, 60_000, 1080, new Blob(['a']))
  await store.remove(VID, 0, 60_000, 1080)
})
