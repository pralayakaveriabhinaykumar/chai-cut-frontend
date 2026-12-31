import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// A home of its own, with no maker in it: nothing real is read, made or paid for
const TOP = mkdtempSync(join(tmpdir(), 'ready-')), HOME = join(TOP, 'ready')
mkdirSync(join(HOME, 'templates', 'red-story'), { recursive: true }); mkdirSync(join(HOME, 'jobs'))
writeFileSync(join(HOME, 'templates', 'red-story', 'template.json'), JSON.stringify({ name: 'Red story', about: 'x', frames: 461, scenes: [],
  places: [{ id: 'picture-1', kind: 'picture', label: 'Your picture 1', from_frame: 33, to_frame: 62, seconds: 1 }, { id: 'logo-1', kind: 'logo', label: 'Your logo' }],
  logos: [{ place: 'logo-1', box: [.39, .77, .22, .04], spans: [[0, 461]] }] }))
process.env.READY_TEMPLATES_DIR = HOME
const lib = import('./readyTemplates')
after(() => rmSync(TOP, { recursive: true, force: true, maxRetries: 5 }))

const body = (s: string) => new Blob([s]).stream() as ReadableStream<Uint8Array>
const dir = (id: string) => join(HOME, 'jobs', id), write = (id: string, f: string, d: unknown) => writeFileSync(join(dir(id), f), JSON.stringify(d))
const status = (state: string) => ({ state, done: state === 'ready' ? 1 : .3, step: '', warnings: [] })
const no = (n: number) => (e: unknown) => (e as { status?: number }).status === n

test('the logo place takes a photo, not a video, and knows where it shows', async () => {
  const L = await lib, id = await L.newJob('me', 'red-story')
  await L.saveFile('me', id, 'logo-1', 'My logo.png', body('x'))
  assert.ok(existsSync(join(dir(id), 'logo-1.png')))
  await assert.rejects(L.saveFile('me', id, 'logo-1', 'a.mp4', body('x')), no(415))
  assert.deepEqual((await L.listReadyTemplates())[0].places[1].box, [39, 77, 22, 4])
})
test('with no logo of their own, the reel maker\'s logo is left out; with one it is not', async () => {
  const L = await lib, id = await L.newJob('me', 'red-story')
  await L.saveFile('me', id, 'video', 'a.mp4', body('x')); await L.startJob('me', id, 2)
  assert.deepEqual(JSON.parse(readFileSync(join(dir(id), 'job.json'), 'utf8')).no_logo, ['logo-1'])
  await new Promise(r => setTimeout(r, 300))   // (no maker here: it has failed by now)
  await L.saveFile('me', id, 'logo-1', 'l.png', body('x')); await L.startJob('me', id, NaN)
  const job = JSON.parse(readFileSync(join(dir(id), 'job.json'), 'utf8'))
  assert.deepEqual(job.no_logo, []); assert.equal(job.start_s, 2)
  await new Promise(r => setTimeout(r, 300))
})
test('another main video throws the old words away; another picture does not', async () => {
  const L = await lib, id = await L.newJob('me', 'red-story')
  await L.saveFile('me', id, 'video', 'a.mp4', body('x'))
  write(id, 'captions.json', { captions: [{ scene: 1, line: 0, text: 'hi', at_ms: 5 }] }); write(id, 'words_status.json', status('ready'))
  await L.saveFile('me', id, 'picture-1', 'p.jpg', body('x'))
  assert.equal((await L.draftOf('me', id)).words.captions.length, 1)
  await L.saveFile('me', id, 'video', 'b.mov', body('x'))
  const d = await L.draftOf('me', id)
  assert.equal(d.words.state, 'new'); assert.deepEqual(d.files, { video: { name: 'b.mov', still: false }, 'picture-1': { name: 'p.jpg', still: true } })
})
test('My videos: only this person\'s, the newest first, empty starts left out', async () => {
  const L = await lib
  await L.newJob('ann', 'red-story')
  const draft = await L.newJob('ann', 'red-story'); await L.saveFile('ann', draft, 'video', 'a.mp4', body('x'))
  const made = await L.newJob('ann', 'red-story'); write(made, 'status.json', status('ready')); writeFileSync(join(dir(made), 'result.mp4'), 'v')
  const lost = await L.newJob('bob', 'red-story'); write(lost, 'status.json', status('ready'))
  mkdirSync(join(HOME, 'jobs', 'not-a-job'), { recursive: true })
  const v = await L.listVideos('ann')
  assert.deepEqual(new Set(v.map(x => `${x.id} ${x.state}`)), new Set([`${draft} new`, `${made} ready`]))
  assert.ok(v[0].at >= v[1].at)
  assert.equal((await L.listVideos('bob'))[0].state, 'failed')   // (its file is gone: never "ready")
})
test('Change and make again: a copy with the files and words, the finished one untouched', async () => {
  const L = await lib, id = await L.newJob('me', 'red-story')
  await L.saveFile('me', id, 'video', 'Holiday.mp4', body('x')); write(id, 'captions.json', { captions: [] }); write(id, 'words_status.json', status('ready')); write(id, 'status.json', status('ready')); writeFileSync(join(dir(id), 'result.mp4'), 'v')
  await assert.rejects(L.copyJob('someone else', id), no(404))
  const c = await L.copyJob('me', id), d = await L.draftOf('me', c)
  assert.equal(d.state, 'new'); assert.equal(d.files.video.name, 'Holiday.mp4'); assert.equal(d.words.state, 'ready')
  assert.ok(!existsSync(join(dir(c), 'result.mp4')) && existsSync(join(dir(id), 'result.mp4')))
})
test('Delete: only your own, and never one that is being made', async () => {
  const L = await lib, id = await L.newJob('me', 'red-story')
  await assert.rejects(L.deleteJob('someone else', id), no(404))
  write(id, 'status.json', { ...status('running'), pid: process.pid }); await assert.rejects(L.deleteJob('me', id), no(409))
  write(id, 'status.json', status('failed')); await L.deleteJob('me', id); assert.ok(!existsSync(dir(id)))
  await assert.rejects(L.deleteJob('me', '../templates'), no(404))
})
test('My videos still opens while another video is being deleted or started', async () => {
  const L = await lib
  for (let i = 0; i < 40; i++) {
    const id = await L.newJob('eve', 'red-story'); write(id, 'status.json', status('failed'))
    const [v] = await Promise.all([L.listVideos('eve'), L.listVideos('eve'), rmSync(dir(id), { recursive: true, force: true, maxRetries: 5 }), L.listVideos('eve')])
    assert.ok(Array.isArray(v))
  }
  const bad = await L.newJob('eve', 'red-story'); write(bad, 'status.json', status('failed')); mkdirSync(join(dir(bad), 'result.mp4'))
  assert.equal((await L.listVideos('eve')).length, 1)
})
// A stand-in for the maker: a program with the maker's command line, and one it started itself
const maker = async (id: string) => {
  const p = spawn(process.execPath, ['-e', 'const c=require("child_process").spawn(process.execPath,["-e","setInterval(()=>{},1e3)"]);console.log(c.pid);setInterval(()=>{},1e3)', join(HOME, 'make.py'), dir(id)], { stdio: ['ignore', 'pipe', 'ignore'] })
  const child = Number(String(await new Promise(r => p.stdout.once('data', r))))
  write(id, 'status.json', { ...status('running'), pid: p.pid })
  return { pid: p.pid!, child }
}
const lives = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
const LOCK = join(TOP, 'heavy.lock'), hold = (who: string) => { mkdirSync(LOCK); writeFileSync(join(LOCK, 'owner.txt'), who) }
test('Cancel: the maker and what it started stop, its slot is freed, the files and words are kept, and it can be made again', async () => {
  const L = await lib, id = await L.newJob('me', 'red-story'), other = await L.newJob('me', 'red-story')
  await L.saveFile('me', id, 'video', 'Holiday.mp4', body('x')); await L.saveFile('me', id, 'clip-1', 'c.mp4', body('x')); write(id, 'captions.json', { captions: [] }); write(id, 'words_status.json', status('ready'))
  for (const f of ['tall.mp4', 'clip-1_ready.mp4', 'logo0_0.mkv', 'own3.mkv', 'making.mp4']) writeFileSync(join(dir(id), f), 'x')
  const m = await maker(id), o = await maker(other)
  try {
    hold(`Ready templates page: making a video, ~6 min, pid ${m.pid}`)
    await assert.rejects(L.cancelJob('someone else', id), no(404)); assert.ok(lives(m.pid))
    await L.cancelJob('me', id)
    assert.deepEqual([lives(m.pid), lives(m.child), lives(o.pid), lives(o.child)], [false, false, true, true])
    assert.ok(!existsSync(LOCK))
    assert.deepEqual(readdirSync(dir(id)).sort(), ['captions.json', 'clip-1.mp4', 'job.json', 'names.json', 'video.mp4', 'words_status.json'])
    const d = await L.draftOf('me', id); assert.equal(d.state, 'new'); assert.equal(d.words.state, 'ready'); assert.equal(d.files.video.name, 'Holiday.mp4')
    await L.cancelJob('me', id)   // (pressed twice: nothing more happens)
  } finally { for (const p of [m.pid, m.child, o.pid, o.child]) try { process.kill(p) } catch {} }
})
test('Cancel: a slot held by other work is never freed, and a finished video is never touched', async () => {
  const L = await lib, id = await L.newJob('me', 'red-story'), m = await maker(id)
  try { hold('Lane B: another job (pid 5)'); await L.cancelJob('me', id); assert.ok(existsSync(LOCK) && !lives(m.pid)) } finally { rmSync(LOCK, { recursive: true, force: true }); for (const p of [m.pid, m.child]) try { process.kill(p) } catch {} }
  write(id, 'status.json', status('ready')); writeFileSync(join(dir(id), 'result.mp4'), 'v'); await L.cancelJob('me', id)
  assert.ok(existsSync(join(dir(id), 'result.mp4'))); assert.equal((await L.statusOf('me', id)).state, 'ready')
})
