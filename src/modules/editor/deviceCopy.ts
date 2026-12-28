/**
 * Spec 015 stage 3 T035: the device's own range copy, kept in browser storage (OPFS), never uploaded.
 * A strong device (probe `tasks.copy`) in the `DEVICE_TASKS` rollout for `copy` makes the editing copy
 * of a piece itself and keeps it under `videoId:start:end:height`; the editor looks here before asking
 * the server.
 *
 * Built today: the switch check, the store (get / put / remove) and the maker's interface.
 * NOT built today: the encoder itself (`makeDeviceCopy` returns null, so the server's copy is used).
 * TODO(spec 015 T035): decode the original's range with WebCodecs `VideoDecoder` (needs an MP4 demuxer,
 * e.g. mp4box.js, BSD-3) and encode H.264 1080 short side, keyframe every 0.5 s, no B-frames, frame times
 * kept (piece time 0 = start_ms), audio AAC, into an MP4 (a muxer, e.g. mp4-muxer, MIT), in a worker.
 */
import { rolloutOn } from '@/lib/deviceTasks'
import type { DeviceProbe } from '@/modules/device/types'
import { opfsFileName } from './copyPieces'

/** The device makes copies: it says it can (probe) and the switch has this video in the `copy` rollout */
export function deviceCopyAllowed(probe: Pick<DeviceProbe, 'tasks'> | null | undefined, spec: string | undefined | null, videoId: string): boolean {
  return !!probe?.tasks?.copy && rolloutOn(spec, 'copy', videoId)
}

interface WritableLike { write(b: BlobPart): Promise<void>; close(): Promise<void> }
interface FileHandleLike { getFile(): Promise<Blob>; createWritable(): Promise<WritableLike> }
export interface DirLike {
  getFileHandle(name: string, o?: { create?: boolean }): Promise<FileHandleLike>
  removeEntry(name: string): Promise<void>
  getDirectoryHandle(name: string, o?: { create?: boolean }): Promise<DirLike>
}

const DIR = 'copy-pieces'

/** The browser's OPFS folder for copies (throws where there's none) */
async function opfsDir(): Promise<DirLike> {
  const root = await (navigator.storage as unknown as { getDirectory(): Promise<DirLike> }).getDirectory()
  return root.getDirectoryHandle(DIR, { create: true })
}

/** The store. Never throws: no storage, or anything wrong → none (the server's copy is used) */
export function deviceCopyStore(dir: () => Promise<DirLike> = opfsDir) {
  return {
    async get(videoId: string, startMs: number, endMs: number, height: number): Promise<Blob | null> {
      try {
        const f = await (await (await dir()).getFileHandle(opfsFileName(videoId, startMs, endMs, height))).getFile()
        return f.size > 0 ? f : null
      } catch { return null }
    },
    async put(videoId: string, startMs: number, endMs: number, height: number, blob: Blob): Promise<void> {
      try {
        const w = await (await (await dir()).getFileHandle(opfsFileName(videoId, startMs, endMs, height), { create: true })).createWritable()
        await w.write(blob)
        await w.close()
      } catch { /* (no storage: nothing kept) */ }
    },
    async remove(videoId: string, startMs: number, endMs: number, height: number): Promise<void> {
      try { await (await dir()).removeEntry(opfsFileName(videoId, startMs, endMs, height)) } catch { /* (none) */ }
    },
  }
}

/**
 * Makes a piece's copy on this device. Not built yet (see the TODO above): always null, so the editor
 * asks the server. The signature is what the hook calls.
 */
export async function makeDeviceCopy(_src: string, _startMs: number, _endMs: number, _height: number, _signal?: AbortSignal): Promise<Blob | null> {
  return null
}
