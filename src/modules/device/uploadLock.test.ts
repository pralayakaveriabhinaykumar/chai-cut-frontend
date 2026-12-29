import { test } from 'node:test'
import assert from 'node:assert/strict'
import { acquireDeviceLock, deviceLockId, type LockEnv } from './uploadLock'

// Spec 015 T013b: the same upload open in two tabs → only one runs the device tasks (one sound PUT).
//   npx tsx --test src/modules/device/uploadLock.test.ts

/** Web Locks shared by every "tab" of one browser (the real API's ifAvailable behaviour) */
function sharedLocks() {
  const held = new Set<string>()
  return {
    request(name: string, opts: { ifAvailable: boolean }, cb: (lock: { name: string } | null) => Promise<unknown>) {
      if (held.has(name)) return Promise.resolve(cb(null))
      held.add(name)
      return Promise.resolve(cb({ name })).finally(() => held.delete(name))
    },
  }
}
/** localStorage shared by every "tab" (the fallback when Web Locks are missing) */
function sharedStorage() {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v) }, removeItem: (k: string) => { m.delete(k) } }
}
const file = { name: 'talk.mp4', size: 123456789, lastModified: 1766800000000 }

/** Two tabs each pick the file and try to copy + PUT the sound: how many PUTs happen */
async function twoTabs(env1: LockEnv, env2: LockEnv) {
  let puts = 0
  const tab = async (env: LockEnv) => {
    const release = await acquireDeviceLock(deviceLockId(file), env)
    if (!release) return false
    await new Promise(r => setTimeout(r, 20))   // the copy and the PUT take a while
    puts++
    release()
    return true
  }
  const ran = await Promise.all([tab(env1), tab(env2)])
  return { puts, ran }
}

test('the lock id is the file itself (name, size, last change): the same in every tab', () => {
  assert.equal(deviceLockId(file), deviceLockId({ ...file }))
  assert.notEqual(deviceLockId(file), deviceLockId({ ...file, size: 1 }))
  assert.ok(deviceLockId(file).startsWith('shortcut-device:'))
})

test('Web Locks: two tabs → one sound PUT', async () => {
  const locks = sharedLocks()
  const { puts, ran } = await twoTabs({ locks }, { locks })
  assert.equal(puts, 1)
  assert.deepEqual(ran.filter(Boolean).length, 1)
})

test('Web Locks: released after the first tab is done → a later upload of it may run again', async () => {
  const locks = sharedLocks()
  const a = await acquireDeviceLock('x', { locks })
  assert.ok(a)
  assert.equal(await acquireDeviceLock('x', { locks }), null)
  a()
  await new Promise(r => setTimeout(r, 0))
  const b = await acquireDeviceLock('x', { locks })
  assert.ok(b)
  b()
})

test('no Web Locks: the localStorage lease gives one tab the tasks', async () => {
  const storage = sharedStorage()
  let t = 1_000_000
  const now = () => t
  const { puts } = await twoTabs({ storage, now, owner: 'tab-a' }, { storage, now, owner: 'tab-b' })
  assert.equal(puts, 1)
})

test('localStorage lease: a tab that died (lease ran out) does not hold the upload forever', async () => {
  const storage = sharedStorage()
  let t = 1_000_000
  const now = () => t
  const a = await acquireDeviceLock('y', { storage, now, owner: 'a', renewMs: 0 })
  assert.ok(a)
  assert.equal(await acquireDeviceLock('y', { storage, now, owner: 'b', renewMs: 0 }), null)
  t += 60_000   // tab a closed without letting go: its lease ran out
  const b = await acquireDeviceLock('y', { storage, now, owner: 'b', renewMs: 0 })
  assert.ok(b)
  b()
  a()   // (a late release from the dead tab leaves b's lease alone)
  assert.ok(storage.getItem('shortcut-device-lease:y') === null || !storage.getItem('shortcut-device-lease:y')!.includes('"a"'))
})

test('nothing to lock with (no Web Locks, storage blocked): this tab runs (one tab is the usual case)', async () => {
  const release = await acquireDeviceLock('z', { storage: { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') }, removeItem: () => {} } })
  assert.ok(release)
  release()
  const r2 = await acquireDeviceLock('z', {})
  assert.ok(r2)
})
