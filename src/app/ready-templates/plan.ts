/** Ready templates (spec 016): the page's rules, with no screen in them (plan.test.ts) */
export type Kind = 'picture' | 'clip' | 'logo'
type Place = { id: string; kind: Kind; label: string }
export type WordsState = 'none' | 'reading' | 'ready' | 'failed'

export const MAX_FILE = 500 * 1024 * 1024
export const isPhoto = (name: string) => /\.(jpe?g|png|webp)$/i.test(name)
export const isVideo = (name: string) => /\.(mp4|mov|m4v|webm|mkv)$/i.test(name)

/** Why this file cannot go there, or null. place null: the main video */
export function checkFile(place: Place | null, name: string, size: number): string | null {
  if (!place && !isVideo(name)) return 'Please add a video here (MP4 or MOV).'
  if (place && place.kind !== 'clip' && !isPhoto(name)) return `${place.label} needs a photo (JPG, PNG or WEBP).`
  if (place?.kind === 'clip' && !isPhoto(name) && !isVideo(name)) return `${place.label} needs a video or a photo (MP4, MOV, JPG or PNG).`
  return size > MAX_FILE ? 'This file is bigger than 500 MB. Please add a smaller one.' : null
}

/** Add many: photos to the empty picture places, then the clips; videos to the clips. The logo is always picked on its own */
export function fillPlaces(places: Place[], taken: ReadonlySet<string>, names: string[]): { put: { place: string; file: number }[]; left: number } {
  const full = new Set(taken), put: { place: string; file: number }[] = []
  names.forEach((name, file) => {
    const free = (kind: Kind) => places.find(p => p.kind === kind && !full.has(p.id))
    const p = isPhoto(name) ? free('picture') ?? free('clip') : isVideo(name) ? free('clip') : undefined
    if (p) { full.add(p.id); put.push({ place: p.id, file }) }
  })
  return { put, left: names.length - put.length }
}

/** What the main button says and does; act null: it waits */
export function nextStep({ video, sending, words }: { video: boolean; sending: boolean; words: WordsState }): { act: 'video' | 'words' | 'make' | null; label: string; hint: string } {
  if (!video) return { act: 'video', label: 'Add your main video', hint: 'First, add your main video.' }
  if (words !== 'ready') return { act: 'words', label: 'Check your words', hint: 'Next, check the words that will show on screen.' }
  if (sending) return { act: null, label: 'Adding your files', hint: 'Your files are being added.' }
  return { act: 'make', label: 'Make my video', hint: 'Ready to make. Add pictures and clips if you want them.' }
}

export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
export const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

export function whenText(ms: number, now: number): string {
  const d = new Date(ms), day = (t: number) => new Date(t).setHours(0, 0, 0, 0), days = Math.round((day(now) - day(ms)) / 86400000)
  const h = d.getHours(), time = `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()]
  return `${days === 0 ? 'Today' : days === 1 ? 'Yesterday' : `${d.getDate()} ${month}`}, ${time}`
}
