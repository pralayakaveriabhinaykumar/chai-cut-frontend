/**
 * "Ready templates" (spec 014), for testing on this PC only (the owner, 29 Dec 2026): two reels as templates, filled with a person's own
 * video by use-template/ready/make.py. Nothing goes to the database, storage or the worker; everywhere but a local dev server it is not there.
 */
import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const HOME = process.env.READY_TEMPLATES_DIR || resolve(/* turbopackIgnore: true */ process.cwd(), '..', 'use-template', 'ready')
export const readyTemplatesOn = () => process.env.NODE_ENV === 'development' && existsSync(join(HOME, 'make.py'))

export const MAX_FILE = 500 * 1024 * 1024
const ID = /^[a-z][a-z-]{2,40}$/, JOB = /^[0-9a-f-]{36}$/, SLOT = /^(video|picture-\d{1,2}|clip-\d{1,2}|logo-\d{1,2})$/
const EXT: Record<string, string> = { mp4: 'video/mp4', mov: 'video/quicktime', m4v: 'video/mp4', webm: 'video/webm', mkv: 'video/x-matroska', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }

// (a logo has no moment of its own: it shows for much of the video. box: where it shows, % of the frame: left, top, width, height)
export type ReadyPlace = { id: string; kind: 'picture' | 'clip' | 'logo'; label: string; from_frame?: number; to_frame?: number; seconds?: number; box?: [number, number, number, number] }
export type ReadyTemplate = { id: string; name: string; about: string; seconds: number; places: ReadyPlace[] }
export type ReadyStatus = { state: 'new' | 'running' | 'ready' | 'failed'; done: number; step: string; warnings: string[]; error?: string; left_s?: number | null; template: string }

const problem = (status: number, message: string) => Object.assign(new Error(message), { status })

type Logo = { place: string; box: number[]; spans?: number[][] }
const withBoxes = (t: { places: ReadyPlace[]; logos?: Logo[] }): ReadyPlace[] => t.places.map(p => {
  const q = p.kind === 'logo' ? t.logos?.find(l => l.place === p.id && l.spans) : undefined
  return q ? { ...p, box: q.box.map(v => Math.round(v * 1000) / 10) as ReadyPlace['box'] } : p
})

export async function listReadyTemplates(): Promise<ReadyTemplate[]> {
  const out: ReadyTemplate[] = []
  for (const id of (await readdir(join(HOME, 'templates'))).sort()) {
    if (!ID.test(id) || !existsSync(join(HOME, 'templates', id, 'template.json'))) continue
    const t = JSON.parse(await readFile(join(HOME, 'templates', id, 'template.json'), 'utf8'))
    out.push({ id, name: t.name, about: t.about, seconds: t.frames / 30, places: withBoxes(t) })
  }
  return out
}

export function previewPath(id: string, name: string): string | null {
  return ID.test(id) && (name === 'preview.mp4' || name === 'poster.jpg' || name === 'sound.m4a') && existsSync(join(HOME, 'templates', id, name)) ? join(HOME, 'templates', id, name) : null
}

type Job = { template: string; start_s: number; user: string; no_logo?: string[] }
async function jobOf(job: string, user: string): Promise<{ dir: string; job: Job }> {
  const dir = JOB.test(job) ? join(HOME, 'jobs', job) : ''
  const j = dir && existsSync(join(dir, 'job.json')) ? (JSON.parse(await readFile(join(dir, 'job.json'), 'utf8')) as Job) : null
  if (!j || j.user !== user) throw problem(404, 'This video is not here any more.')
  return { dir, job: j }
}

export async function newJob(user: string, template: string): Promise<string> {
  if (!ID.test(template) || !existsSync(join(HOME, 'templates', template, 'template.json'))) throw problem(404, 'This template is not here any more.')
  const id = randomUUID()
  await mkdir(join(HOME, 'jobs', id), { recursive: true })
  await writeFile(join(HOME, 'jobs', id, 'job.json'), JSON.stringify({ template, start_s: 0, user } satisfies Job))
  return id
}

async function clear(dir: string, slot: string) {
  for (const f of await readdir(dir)) if (f.startsWith(`${slot}.`)) await rm(join(dir, f), { force: true })
}

/** One file into its place, straight to the disk; the old one there goes */
export async function saveFile(user: string, id: string, slot: string, name: string, body: ReadableStream<Uint8Array> | null) {
  const { dir } = await jobOf(id, user), ext = name.split('.').pop()?.toLowerCase() ?? ''
  if (!SLOT.test(slot)) throw problem(400, 'This place is not in the template.')
  if (!EXT[ext] || (slot === 'video' && !EXT[ext].startsWith('video/')) || (/^(picture|logo)/.test(slot) && !EXT[ext].startsWith('image/'))) throw problem(415, /^(picture|logo)/.test(slot) ? 'Please add a photo (JPG, PNG or WEBP).' : slot === 'video' ? 'Please add a video (MP4 or MOV).' : 'Please add a video or a photo (MP4, MOV, JPG or PNG).')
  if (!body) throw problem(400, 'The file is empty.')
  if ((await statusOf(user, id)).state === 'running') throw problem(409, 'This video is being made right now.')
  if (slot === 'video') await notListening(user, id)
  const part = join(dir, `${slot}.${ext}.part`), f = await open(part, 'w')
  let size = 0
  try {
    for await (const piece of body as unknown as AsyncIterable<Uint8Array>) {
      size += piece.byteLength
      if (size > MAX_FILE) throw problem(413, 'This file is bigger than 500 MB. Please add a smaller one.')
      await f.write(piece)
    }
  } catch (e) { await f.close(); await rm(part, { force: true }); throw e }
  await f.close()
  if (!size) { await rm(part, { force: true }); throw problem(400, 'The file is empty.') }
  for (const old of await readdir(dir)) if (old.startsWith(`${slot}.`) && !old.endsWith('.part')) await rm(join(dir, old), { force: true })
  await rename(part, join(/* turbopackIgnore: true */ dir, `${slot}.${ext}`))
  await writeFile(join(dir, 'names.json'), JSON.stringify({ ...(await namesOf(dir)), [slot]: name.slice(0, 120) }))
  if (slot === 'video') await forgetWords(dir)
}

export async function removeFile(user: string, id: string, slot: string) {
  const { dir } = await jobOf(id, user)
  if (!SLOT.test(slot)) throw problem(400, 'This place is not in the template.')
  if ((await statusOf(user, id)).state === 'running') throw problem(409, 'This video is being made right now.')
  if (slot === 'video') { await notListening(user, id); await forgetWords(dir) }
  await clear(dir, slot)
}

const namesOf = async (dir: string): Promise<Record<string, string>> => { try { return JSON.parse(await readFile(join(dir, 'names.json'), 'utf8')) } catch { return {} } }
/** Another main video: the words read from the old one never go on it */
const forgetWords = async (dir: string) => { for (const f of ['captions.json', 'words_status.json']) await rm(join(/* turbopackIgnore: true */ dir, f), { force: true }) }
async function notListening(user: string, id: string) { if ((await wordsOf(user, id)).state === 'running') throw problem(409, 'We are still listening to your video. Please try again in a moment.') }

async function filesIn(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const f of await readdir(dir)) { const [slot, ext, more] = f.split('.'); if (SLOT.test(slot) && EXT[ext] && !more) out[slot] = f }
  return out
}

/** What has been added so far, so that a reload or another day loses nothing */
export type ReadyDraft = { job: string; template: string; start_s: number; state: ReadyStatus['state']; files: Record<string, { name: string; still: boolean }>; words: ReadyWords }
export async function draftOf(user: string, id: string): Promise<ReadyDraft> {
  const { dir, job } = await jobOf(id, user), names = await namesOf(dir), files: ReadyDraft['files'] = {}
  for (const [slot, f] of Object.entries(await filesIn(dir))) files[slot] = { name: names[slot] ?? f, still: EXT[f.split('.')[1]].startsWith('image/') }
  return { job: id, template: job.template, start_s: job.start_s, state: (await statusOf(user, id)).state, files, words: await wordsOf(user, id) }
}

export async function addedPath(user: string, id: string, slot: string): Promise<string> {
  const { dir } = await jobOf(id, user), f = (await filesIn(dir))[slot]
  if (!f) throw problem(404, 'This file is not here any more.')
  return join(dir, f)
}

/** My videos: everything this person has started, the newest first */
export type ReadyVideo = Omit<ReadyStatus, 'warnings'> & { id: string; at: number }
async function videoOf(user: string, id: string): Promise<ReadyVideo | null> {
  const { dir, job } = await jobOf(id, user), { warnings: _w, ...s } = await progress(dir, 'status.json', job.template), made = s.state !== 'new'
  if (!made && !Object.keys(await filesIn(dir)).length) return null
  const gone = s.state === 'ready' && !existsSync(join(dir, 'result.mp4')), at = (await stat(join(dir, made ? 'status.json' : 'job.json'))).mtimeMs
  return { ...s, ...(gone ? { state: 'failed' as const, error: 'The file of this video is not here any more.' } : {}), id, at }
}
export async function listVideos(user: string): Promise<ReadyVideo[]> {
  const out: ReadyVideo[] = []
  for (const id of await readdir(join(HOME, 'jobs')).catch(() => [] as string[])) {
    const v = await videoOf(user, id).catch(() => null)   // (deleted, or just being written, while the list is read: not in it this time)
    if (v) out.push(v)
  }
  return out.sort((a, b) => b.at - a.at)
}

/** Change and make again: a new one with the same files and words; the finished video stays as it is */
export async function copyJob(user: string, id: string): Promise<string> {
  const { dir, job } = await jobOf(id, user), to = await newJob(user, job.template), there = join(HOME, 'jobs', to)
  await writeFile(join(there, 'job.json'), JSON.stringify({ template: job.template, start_s: job.start_s, user } satisfies Job))
  for (const f of [...Object.values(await filesIn(dir)), 'names.json', 'captions.json', 'words_status.json']) if (existsSync(join(dir, f))) await copyFile(join(dir, f), join(there, f))
  return to
}

export async function deleteJob(user: string, id: string) {
  const { dir } = await jobOf(id, user)
  if ((await statusOf(user, id)).state === 'running') throw problem(409, 'This video is being made right now.')
  await notListening(user, id)
  await rm(dir, { recursive: true, force: true, maxRetries: 3 })
}

const quiet = (exe: string, args: string[]) => new Promise<string>((done, fail) => execFile(exe, args, { windowsHide: true, timeout: 20000 }, (e, out) => (e ? fail(e) : done(out))))
/** The makers at work on this one, found by their own command line: a number kept in a file could belong to another program by now */
const makersOf = async (id: string) => (await quiet('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Get-CimInstance -Query "select ProcessId from Win32_Process where Name <> 'powershell.exe' and CommandLine like '%make.py%' and CommandLine like '%${id}%'" | ForEach-Object { $_.ProcessId }`])).split(/\s+/).filter(Boolean)

/** Cancel: stops the making. What was added and the words are kept, so it is "not finished" again; a finished video is left alone */
export async function cancelJob(user: string, id: string) {
  const { dir } = await jobOf(id, user)
  if ((await statusOf(user, id)).state !== 'running') return
  const pids = await makersOf(id)
  for (const p of pids) await quiet('taskkill.exe', ['/PID', p, '/T', '/F']).catch(() => '')   // (/T: and all it started. Gone with the one before it: fine)
  for (let i = 0; i < 20 && pids.some(p => alive(Number(p))); i++) await new Promise(r => setTimeout(r, 100))
  if (pids.some(p => alive(Number(p)))) throw problem(500, 'We could not stop this video. Please try again.')
  // (it was the one at work: the next video may start. The slot of other work is never freed)
  const lock = join(HOME, '..', 'heavy.lock'), owner = /^Ready templates page.* pid (\d+)$/.exec(await readFile(join(lock, 'owner.txt'), 'utf8').catch(() => ''))
  if (owner && pids.includes(owner[1])) await rm(lock, { recursive: true, force: true, maxRetries: 3 })
  if ((await statusOf(user, id)).state === 'ready') return   // (it was ready just before it was stopped)
  const keep = new Set([...Object.values(await filesIn(dir)), 'job.json', 'names.json', 'captions.json', 'words_status.json'])
  for (const f of await readdir(dir)) if (!keep.has(f)) await rm(join(dir, f), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}

/** The maker, on its own: it goes on when the page or this server is closed */
async function run(dir: string, status: string, args: string[] = []) {
  const file = join(dir, status)
  const p = spawn(join(HOME, '..', 'venv', 'Scripts', 'python.exe'), [join(HOME, 'make.py'), dir, ...args], { cwd: HOME, detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' } })
  p.on('error', () => { void writeFile(file, JSON.stringify({ state: 'failed', done: 0, step: '', warnings: [], error: 'The maker could not start on this PC.' })) })
  await writeFile(file, JSON.stringify({ state: 'running', done: 0, step: 'Starting', warnings: [], pid: p.pid ?? 0, at: Date.now() / 1000 }))
  p.unref()
}
const from = (start: number, kept: number) => (Number.isFinite(start) ? Math.max(0, start) : kept)
const hasVideo = async (dir: string) => { if (!(await readdir(dir)).some(f => f.startsWith('video.') && !f.endsWith('.part'))) throw problem(400, 'Please add your video first.') }

export async function startJob(user: string, id: string, start: number) {
  const { dir, job } = await jobOf(id, user)
  if ((await statusOf(user, id)).state === 'running') return
  await hasVideo(dir)
  // (the reel maker's own logo is never put on somebody's video: a logo place left empty stays empty. Owner, 31 Dec 2026)
  const mine = await filesIn(dir), no_logo = ((await listReadyTemplates()).find(t => t.id === job.template)?.places ?? []).filter(p => p.kind === 'logo' && !mine[p.id]).map(p => p.id)
  await writeFile(join(dir, 'job.json'), JSON.stringify({ ...job, start_s: from(start, job.start_s), no_logo }))
  await run(dir, 'status.json')
}

// The words on screen: what is said in the video, in the reel's places (make.py words)
export type ReadyCaption = { scene: number; line: number; text: string; at_ms: number }
export type ReadyWords = { state: ReadyStatus['state']; error?: string; captions: ReadyCaption[] }
const MOST_LETTERS = 40

export async function startWords(user: string, id: string, start: number) {
  const { dir, job } = await jobOf(id, user)
  if ((await statusOf(user, id)).state === 'running') throw problem(409, 'This video is being made right now.')
  if ((await wordsOf(user, id)).state === 'running') return
  await hasVideo(dir)
  await rm(join(dir, 'captions.json'), { force: true })
  await writeFile(join(dir, 'job.json'), JSON.stringify({ ...job, start_s: from(start, job.start_s) }))
  await run(dir, 'words_status.json', ['words'])
}

export async function wordsOf(user: string, id: string): Promise<ReadyWords> {
  const { dir, job } = await jobOf(id, user), s = await progress(dir, 'words_status.json', job.template)
  if (s.state !== 'ready') return { state: s.state, error: s.error, captions: [] }
  return { state: 'ready', captions: JSON.parse(await readFile(join(dir, 'captions.json'), 'utf8')).captions }
}

export async function saveCaptions(user: string, id: string, sent: unknown) {
  const { dir } = await jobOf(id, user)
  if ((await statusOf(user, id)).state === 'running') throw problem(409, 'This video is being made right now.')
  const file = join(dir, 'captions.json')
  if (!existsSync(file) || !Array.isArray(sent)) throw problem(400, 'The words of your video are not read yet.')
  const kept = JSON.parse(await readFile(file, 'utf8')) as { captions: ReadyCaption[] }
  const text = new Map(sent.map(c => [`${c?.scene}:${c?.line}`, String(c?.text ?? '').replace(/\s+/g, ' ').trim().slice(0, MOST_LETTERS)]))
  await writeFile(file, JSON.stringify({ ...kept, captions: kept.captions.map(c => ({ ...c, text: text.get(`${c.scene}:${c.line}`) ?? c.text })) }))
}

const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }

export async function statusOf(user: string, id: string): Promise<ReadyStatus> {
  const { dir, job } = await jobOf(id, user)
  return progress(dir, 'status.json', job.template)
}

async function progress(dir: string, file: string, template: string): Promise<ReadyStatus> {
  let s: (ReadyStatus & { pid?: number }) | null = null
  // (the maker writes it many times: a read in the middle of that is tried again)
  for (let i = 0; i < 4 && !s; i++) {
    if (!existsSync(join(dir, file))) { if (i === 3) return { state: 'new', done: 0, step: '', warnings: [], template: template }; await new Promise(r => setTimeout(r, 40)); continue }
    try { s = JSON.parse(await readFile(join(dir, file), 'utf8')) } catch { await new Promise(r => setTimeout(r, 60)) }
  }
  if (!s) return { state: 'running', done: 0, step: 'Working', warnings: [], template: template }
  const { pid, ...rest } = s
  if (s.state === 'running' && pid && !alive(pid)) return { ...rest, state: 'failed', error: 'The maker stopped before it was done. Your files are kept, please press Try again.', template: template }
  return { ...rest, template: template }
}

export async function resultPath(user: string, id: string): Promise<string> {
  const { dir } = await jobOf(id, user), f = join(dir, 'result.mp4')
  if (!existsSync(f)) throw problem(404, 'The video is not ready yet.')
  return f
}

/** A file on this PC as an answer, a part of it when the player asks for one */
export async function sendFile(path: string, range: string | null, headers: Record<string, string> = {}): Promise<Response> {
  const size = (await stat(path)).size, m = range ? /^bytes=(\d*)-(\d*)$/.exec(range) : null
  let from = 0, to = size - 1
  if (m && (m[1] || m[2])) {
    if (m[1]) { from = Number(m[1]); if (m[2]) to = Math.min(to, Number(m[2])) } else from = Math.max(0, size - Number(m[2]))
    if (from > to || from >= size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
    to = Math.min(to, from + 4 * 1024 * 1024 - 1)
  }
  const f = await open(path, 'r')
  let at = from
  const body = new ReadableStream<Uint8Array>({
    async pull(c) {
      const buf = Buffer.allocUnsafe(Math.min(256 * 1024, to - at + 1)), { bytesRead } = await f.read(buf, 0, buf.length, at)
      if (bytesRead) { at += bytesRead; c.enqueue(new Uint8Array(buf.subarray(0, bytesRead))) }
      if (!bytesRead || at > to) { await f.close(); c.close() }
    },
    async cancel() { await f.close() },
  })
  return new Response(body, { status: m ? 206 : 200, headers: { 'Content-Type': (path.endsWith('.m4a') ? 'audio/mp4' : EXT[path.split('.').pop() ?? '']) ?? 'application/octet-stream', 'Content-Length': String(to - from + 1), 'Accept-Ranges': 'bytes', ...(m ? { 'Content-Range': `bytes ${from}-${to}/${size}` } : {}), ...headers } })
}

/** Every route's shell: only here, only signed in, a problem told in plain words */
export async function here(run: (user: string) => Promise<Response>): Promise<Response> {
  if (!readyTemplatesOn()) return Response.json({ error: 'Not found' }, { status: 404 })
  const { auth } = await import('@/auth')
  const user = (await auth())?.user?.id
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 })
  try { return await run(user) } catch (e) {
    const status = (e as { status?: number }).status
    if (!status) console.error('[ready templates]', e)
    return Response.json({ error: status ? (e as Error).message : 'Something went wrong. Please try again.' }, { status: status ?? 500 })
  }
}
