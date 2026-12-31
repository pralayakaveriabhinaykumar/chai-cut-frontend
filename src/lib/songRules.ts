/**
 * The creator's own song for a talking head Pro edit (TALK_SONG): what the file may be. Pure: the page asks before it uploads, the
 * server asks again before it signs. The worker listens to the file itself (its own_song.py: silent, too short, noise, unreadable).
 */

/** The worker takes a song of up to 15 minutes, and the largest usual file of that length (WAV, 48 kHz, stereo) is 173 MB. A video is
 *  taken for its sound: 200 MB is a whole saved music video, or about 3 minutes as an iPhone films (60 MB a minute). Larger, and a
 *  phone's upload takes many minutes for a sound that would be 5 MB */
export const SONG_MAX_BYTES = 200 * 1024 * 1024

/** By the name's ending; stored with this type, whatever the browser calls it. Only what the worker opens (own_song.py SAFE) */
const TYPES: Record<string, string> = {
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac', amr: 'audio/amr',
  aif: 'audio/aiff', aiff: 'audio/aiff', caf: 'audio/x-caf', wma: 'audio/x-ms-wma',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', '3gp': 'video/3gpp', avi: 'video/x-msvideo',
}
export const SONG_ACCEPT = ['audio/*', 'video/*', ...Object.keys(TYPES).map(e => `.${e}`)].join(',')

export type SongFile = { ok: true; ext: string; type: string } | { ok: false; status: number; error: string }
export function checkSongFile(f: { name: string; type?: string; size: number }): SongFile {
  const no = (status: number, error: string): SongFile => ({ ok: false, status, error })
  const named = /\.([a-z0-9]{1,8})$/i.exec(f.name)?.[1].toLowerCase(), said = (f.type ?? '').toLowerCase()
  // (some phones give a file with no ending: then by its type. A playlist and a MIDI file call themselves audio and have no sound in them)
  const ext = named ?? (/mpegurl|scpls|midi/.test(said) ? '' : said.startsWith('audio/') ? 'm4a' : said.startsWith('video/') ? 'mp4' : '')
  if (!Object.hasOwn(TYPES, ext)) return no(415, 'This file is not a song I can use. Choose an MP3, M4A or WAV file, or a video.')
  if (!(f.size > 0)) return no(400, 'This file is empty. Choose another one.')
  if (f.size > SONG_MAX_BYTES) return no(413, 'This file is too large. A song can be up to 200 MB. Choose a smaller file, or an MP3 of the song.')
  return { ok: true, ext, type: TYPES[ext] }
}
/** A film, whatever its sound: by its type, or by its name when it has none */
export const isVideoFile = (f: { name: string; type?: string }): boolean => f.type ? f.type.startsWith('video/') : /\.(?:mp4|m4v|mov|webm|mkv|3gp|avi)$/i.test(f.name)
