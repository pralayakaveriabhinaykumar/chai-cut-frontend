/**
 * Spec 015 device engine: what the Web Worker (engine.worker.ts) does with each request. Kept apart from
 * the worker file so it runs under Node in the tests. Never throws: every request gets one answer.
 */
import { copySound, type SoundCopyResult } from './soundCopy'

export interface EngineRequest { id: number; task: 'sound'; file: Blob }
export interface EngineReply { id: number; result: SoundCopyResult }

export async function handleEngineRequest(req: EngineRequest): Promise<EngineReply> {
  const id = typeof req?.id === 'number' ? req.id : -1
  try {
    if (!req || req.task !== 'sound' || !req.file || typeof req.file.slice !== 'function') return { id, result: { ok: false, reason: 'error' } }
    return { id, result: await copySound(req.file) }
  } catch {
    return { id, result: { ok: false, reason: 'error' } }
  }
}
