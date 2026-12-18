import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { CopyObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3'
import sql from '@/lib/db'
import { r2, R2_BUCKET } from '@/lib/r2'
import { safeName } from './media'
import { musicUrl } from './music'
import type { SoundItem } from '@/modules/editor/soundCatalog'
import { CODE_SOUNDS } from '@/modules/editor/soundList'

// The Music tool's sound library (2026-12-17). Its list is the database's sound_library table, and the files
// are in the site's own storage (sounds/<id>.mp3). A site without the table uses the list and the files in the
// code (modules/editor/soundList.ts, public/sounds), so its library is never empty.

const err = (message: string, status: number) => Object.assign(new Error(message), { status })

/** A sound and where its file is in storage (null: in the code) */
type Stored = SoundItem & { file: string | null }

/** How long a list is kept: a sound switched off in the table is gone from the site within this */
const CACHE_MS = 60_000
let kept: { v: Stored[]; t: number } | null = null

const inCode = (): Stored[] => CODE_SOUNDS.map(s => ({ ...s, file: null }))

async function sounds(): Promise<Stored[]> {
  if (kept && Date.now() - kept.t < CACHE_MS) return kept.v
  try {
    const rows = await sql<Stored[]>`
      SELECT id, name, kind, mood AS "group", seconds, search_words AS words, array_to_json(wave) AS wave, file_path AS file
      FROM sound_library WHERE active ORDER BY position, id`
    const v = rows.length ? rows.map(r => ({ ...r })) : inCode()
    kept = { v, t: Date.now() }
    return v
  } catch (e) {
    if ((e as { code?: string })?.code !== '42P01') {
      // The database didn't answer: the last list read, else the code's (asked again next time)
      console.warn('[sounds] list not read:', (e as Error)?.message)
      return kept?.v ?? inCode()
    }
    kept = { v: inCode(), t: Date.now() }
    return kept.v
  }
}

/** Only a sound of our list ever becomes a file name */
async function soundOf(id: string): Promise<Stored> {
  const item = (await sounds()).find(s => s.id === id)
  if (!item) throw err('That sound is not in the library.', 404)
  return item
}

/** The sounds the Music tool lists, in their order */
export async function listSounds(): Promise<SoundItem[]> {
  return (await sounds()).map(({ id, name, kind, group, seconds, words, wave }) => ({ id, name, kind, group, seconds, words, wave }))
}

/** Where the browser plays a sound from: a link to the stored file, or the file in the code */
export async function soundPlayUrl(id: string): Promise<string> {
  const item = await soundOf(id)
  return item.file ? musicUrl(item.file) : `/sounds/${item.id}.mp3`
}

/**
 * Adds a sound of our library to the user's audio storage, exactly as an uploaded song is: it plays after a
 * reload, shows in Media, and is in the export with nothing else to change. The same sound added again is the
 * same file (its key is made from the user and the sound).
 */
export async function importSound(userId: string, id: string): Promise<{ storage_path: string; url: string; duration_ms: number; name: string }> {
  const item = await soundOf(id)
  const h = createHash('sha1').update(`${userId}/${item.id}`).digest('hex')
  const key = [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20, 32)].join('-')
  const storage_path = `audio/${userId}/${key}--${safeName(item.name)}.mp3`
  if (item.file) {
    await r2.send(new CopyObjectCommand({ Bucket: R2_BUCKET, Key: storage_path, CopySource: encodeURI(`${R2_BUCKET}/${item.file}`) }))
  } else {
    const body = await readFile(path.join(process.cwd(), 'public/sounds', `${item.id}.mp3`))
    await r2.send(new PutObjectCommand({ Bucket: R2_BUCKET, Key: storage_path, Body: body, ContentType: 'audio/mpeg' }))
  }
  return { storage_path, url: await musicUrl(storage_path), duration_ms: Math.round(item.seconds * 1000), name: item.name }
}
