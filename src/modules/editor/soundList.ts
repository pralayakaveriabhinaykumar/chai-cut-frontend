import list from './soundLibrary.json'
import type { SoundItem } from './soundCatalog'

/**
 * The sound library's list kept in the code, for a site whose database has no sound_library table (local, live
 * for now): its files are public/sounds/<id>.mp3. Read on the server only (server/services/soundLibrary.ts).
 */
export const CODE_SOUNDS = list as SoundItem[]
