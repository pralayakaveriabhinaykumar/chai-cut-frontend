import sql from '@/lib/db'

/**
 * Spec 015 stage 2 (sound first): the videos columns, made once per process on first use. Add-only; the
 * worker makes the same three (src/schema015/sound.ts, same SQL), so the order of deploys doesn't matter.
 *   audio_key        the sound file copied on the device (`storage_path` with `.sound.m4a`)
 *   device_probe     what the device said it can do (src/modules/device/probe.ts)
 *   sound_length_ms  the sound file's length, measured by the worker (ffprobe), never the browser's
 */
let ready: Promise<void> | null = null
export function ensureSoundSchema(): Promise<void> {
  ready ??= (async () => {
    await sql`ALTER TABLE videos ADD COLUMN IF NOT EXISTS audio_key text`
    await sql`ALTER TABLE videos ADD COLUMN IF NOT EXISTS device_probe jsonb`
    await sql`ALTER TABLE videos ADD COLUMN IF NOT EXISTS sound_length_ms integer`
  })().catch(e => { ready = null; throw e })
  return ready
}
