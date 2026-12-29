export const OUTPUT_WIDTH = 1080
export const OUTPUT_HEIGHT = 1920
export const OUTPUT_ASPECT = '9:16'

/** A part's speed (the editor's Speed): from SPEED_MIN to SPEED_MAX times as filmed. The export
 *  takes the same range (chai-cut-backend: python/render.py, python/audio.py, jobs/render.ts) */
export const SPEED_MIN = 0.1
export const SPEED_MAX = 10

export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024 // 2 GB
export const ACCEPTED_VIDEO_TYPES = ['video/mp4', 'video/quicktime', 'video/x-matroska', 'video/webm']
/** Videos used as they are: the editor plays them and the export cuts them straight from the file
 *  (B-roll and the editor's own pickers take only these). Not MKV (2026-12-04): Safari and iPhones can't play it,
 *  and films in it often carry Dolby / DTS sound no browser plays — it is converted like the list below. (An MP4
 *  or MOV whose sound or picture a browser can't play is caught by the worker, which looks inside the file.) */
export const ACCEPTED_VIDEO_EXTENSIONS = ['.mp4', '.mov', '.m4v', '.webm']
/** Every other video a phone, camera or computer makes (user, 2026-12-02: "we don't know which format the user
 *  uploads"). Taken as a main video: the worker first turns it into an MP4 (chai-cut-backend jobs/normalise.ts —
 *  keep the two lists in step), because a browser can't play most of them and the export can't cut some of them
 *  (FLV and the camera MPEG-TS files, .mts / .m2ts / .ts, lose frames at a cut). A file whose name ends in
 *  something else is still taken when the browser calls it a video, and converted the same way. */
export const CONVERTED_VIDEO_EXTENSIONS = [
  '.mkv', '.avi', '.wmv', '.asf', '.flv', '.f4v', '.ts', '.mts', '.m2ts', '.mpg', '.mpeg', '.m2v', '.vob', '.mod', '.tod',
  '.3gp', '.3g2', '.mxf', '.dv', '.ogv', '.divx', '.rm', '.rmvb',
]
/** What a main video may be: the browser's file picker shows these (and any other video) */
export const UPLOAD_VIDEO_EXTENSIONS = [...ACCEPTED_VIDEO_EXTENSIONS, ...CONVERTED_VIDEO_EXTENSIONS]
/** The upload's file picker: every video, and the listed endings (some systems don't call .mts / .ts / .vob a video) */
export const UPLOAD_VIDEO_ACCEPT = ['video/*', ...UPLOAD_VIDEO_EXTENSIONS].join(',')
/** True when a main video with this name needs the worker's MP4 before it can be opened */
export function needsConversion(filename: string): boolean {
  const ext = '.' + (filename.split('.').pop() ?? '').toLowerCase()
  return !filename.includes('.') || !ACCEPTED_VIDEO_EXTENSIONS.includes(ext)
}
/** A voiceover sent to Pro edit with its clips (only there, and only while the server's VOICEOVER is on). Stored under its own
 *  ending; the worker makes it an MP4 with only sound in it (jobs/normalise.ts) */
export const VOICE_EXTENSIONS = ['.mp3', '.m4a', '.wav', '.aac', '.ogg', '.opus', '.flac', '.amr']
export const isVoiceFile = (name: string, type = '') => type.toLowerCase().startsWith('audio/') || VOICE_EXTENSIONS.includes('.' + (name.split('.').pop() ?? '').toLowerCase())
/** Not a video, though picked as one: a camera's notes file (Sony writes C0001M01.XML beside C0001.MP4), an edit
 *  list from Premiere / Final Cut / DaVinci, a streaming playlist. Said plainly what to upload instead (user, 2026-12-02) */
export function notAVideoMessage(filename: string): string | null {
  const ext = (filename.split('.').pop() ?? '').toLowerCase()
  if (['xml', 'fcpxml', 'xmeml', 'drp', 'prproj', 'mpd', 'm3u8', 'smil'].includes(ext)) {
    return `“${filename}” isn't a video: it's a ${ext === 'mpd' || ext === 'm3u8' || ext === 'smil' ? 'playlist' : 'notes or project'} file, with no picture or sound in it. Upload the video itself — on a camera card, the .MP4 or .MXF file with the same name.`
  }
  return null
}
/** The formats as people know them, for the upload box and help pages */
export const UPLOAD_FORMATS_TEXT = 'MP4, MOV, MKV, WebM, AVI, WMV, FLV, MTS, 3GP, MPEG and more'

export const STORAGE_BUCKET_RAW = 'raw-videos'
export const STORAGE_BUCKET_CLIPS = 'clips'
export const STORAGE_BUCKET_OVERLAYS = 'overlays'

// Sarvam AI supported languages for transcription
export const SARVAM_LANGUAGES = [
  { code: 'te-IN', label: 'Telugu' },
  { code: 'hi-IN', label: 'Hindi' },
  { code: 'en-IN', label: 'Hinglish / English (India)' },
] as const

export const CAPTION_FONTS = [
  { id: 'noto-sans-telugu', label: 'Noto Sans Telugu', file: 'NotoSansTelugu-Regular.ttf' },
  { id: 'noto-sans-devanagari', label: 'Noto Sans Devanagari', file: 'NotoSansDevanagari-Regular.ttf' },
  { id: 'roboto', label: 'Roboto', file: 'Roboto-Regular.ttf' },
  { id: 'montserrat-bold', label: 'Montserrat Bold', file: 'Montserrat-Bold.ttf' },
] as const

export const DEFAULT_CAPTION_STYLE = {
  font: 'noto-sans-telugu',
  size: 100,  // (user, 2026-11-16: 80 still read small in most styles; 100 = a 3-word line ~65% of the width. Slider 20–140)
  color: '#FFFFFF',
  position: 'bottom-center',
  animation: 'karaoke',
} as const

export const JOB_POLL_INTERVAL_MS = 2000

export const VIDEO_CRF = 18 // near-lossless H.264
export const VIDEO_CODEC = 'libx264'
export const AUDIO_CODEC = 'aac'
export const AUDIO_BITRATE = '192k'

/** A video waiting for the worker (status 'uploaded'), or being turned into an MP4 — the worker counts its
 *  download_progress up while it converts (dashboard card and clip board) */
export function preparingLabel(pct?: number | null): string {
  return pct && pct > 0 && pct < 100 ? `Preparing your video · ${Math.floor(pct)}%` : 'Preparing your video…'
}
