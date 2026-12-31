// The covers' fonts (Google Fonts, all OFL), one set for each script. A row of text takes the set of the letters in it.
// A line can also be set in any font of the list (fontList.ts), its script's own font standing in for letters it lacks.
import { FONT_LIST } from './fontList'

export type Face = 'heavy' | 'sans' | 'serif' | 'round'
const SETS: Record<string, { re: RegExp; sample: string; fonts: Record<Face, [family: string, weight: number]> }> = {
  te: { re: /[\u0C00-\u0C7F]/, sample: 'షక్ర', fonts: { heavy: ['Ramabhadra', 400], sans: ['Anek Telugu', 800], serif: ['Noto Serif Telugu', 900], round: ['Baloo Tammudu 2', 800] } },
  hi: { re: /[\u0900-\u097F]/, sample: 'क्षर', fonts: { heavy: ['Anek Devanagari', 800], sans: ['Anek Devanagari', 800], serif: ['Noto Serif Devanagari', 900], round: ['Baloo 2', 800] } },
  ta: { re: /[\u0B80-\u0BFF]/, sample: 'தமி', fonts: { heavy: ['Anek Tamil', 800], sans: ['Anek Tamil', 800], serif: ['Noto Serif Tamil', 900], round: ['Baloo Thambi 2', 800] } },
  kn: { re: /[\u0C80-\u0CFF]/, sample: 'ಕನ್ನ', fonts: { heavy: ['Anek Kannada', 800], sans: ['Anek Kannada', 800], serif: ['Noto Serif Kannada', 900], round: ['Baloo Tamma 2', 800] } },
  ml: { re: /[\u0D00-\u0D7F]/, sample: 'മല', fonts: { heavy: ['Anek Malayalam', 800], sans: ['Anek Malayalam', 800], serif: ['Noto Serif Malayalam', 900], round: ['Baloo Chettan 2', 800] } },
  bn: { re: /[\u0980-\u09FF]/, sample: 'বাং', fonts: { heavy: ['Anek Bangla', 800], sans: ['Anek Bangla', 800], serif: ['Noto Serif Bengali', 900], round: ['Baloo Da 2', 800] } },
  gu: { re: /[\u0A80-\u0AFF]/, sample: 'ગુજ', fonts: { heavy: ['Anek Gujarati', 800], sans: ['Anek Gujarati', 800], serif: ['Noto Serif Gujarati', 900], round: ['Baloo Bhai 2', 800] } },
  pa: { re: /[\u0A00-\u0A7F]/, sample: 'ਪੰਜ', fonts: { heavy: ['Anek Gurmukhi', 800], sans: ['Anek Gurmukhi', 800], serif: ['Noto Serif Gurmukhi', 900], round: ['Baloo Paaji 2', 800] } },
  or: { re: /[\u0B00-\u0B7F]/, sample: 'ଓଡ଼', fonts: { heavy: ['Anek Odia', 800], sans: ['Anek Odia', 800], serif: ['Anek Odia', 800], round: ['Baloo Bhaina 2', 800] } },
  en: { re: /[^]/, sample: 'Ab', fonts: { heavy: ['Anton', 400], sans: ['Anek Latin', 800], serif: ['Noto Serif', 900], round: ['Baloo 2', 800] } },
}
export const scriptOf = (text: string) => Object.keys(SETS).find(k => SETS[k].re.test(text)) ?? 'en'

/** A font's weight and width, as a canvas and a browser are told them */
const cut = (f: { weight: number; family?: string; italic?: true }) => `${f.italic ? 'italic ' : ''}${f.weight}${f.family && !f.italic ? ' condensed' : ''}`
const INFO = new Map(FONT_LIST.map(f => [f.name, f]))
/** A font of the list (not one of the four faces) */
export const listFont = (v: string | undefined) => (v ? INFO.get(v) : undefined)

/** The font a cover's row came in, for the words on it now: an Indian script's own has only plain English letters, so English typed over it takes the English one */
export const rowFont = (font: string, was: string, now: string) => (scriptOf(was) !== 'en' && scriptOf(now) === 'en' ? undefined : listFont(font)?.name)

/** A canvas font: the script's, then the English one for letters and signs it lacks. `family`: a font of the list, first */
export function fontOf(text: string, face: Face, px: number, family?: string): string {
  const [own, weight] = SETS[scriptOf(text)].fonts[face], f = listFont(family)
  if (f) return `${cut(f)} ${px}px "${f.family ?? f.name}", "${own}", "${SETS.en.fonts[face][0]}", "Anek Latin", sans-serif`
  return `${weight} ${px}px "${own}", "${SETS.en.fonts[face][0]}", "Anek Latin", sans-serif`
}
const cssOf = (names: string[], display: string) =>
  `https://fonts.googleapis.com/css2?${names.map(n => { const { weight: w, family, italic } = INFO.get(n)!; if (italic) return `family=${family!.replace(/ /g, '+')}:ital@1`; if (family) return `family=${family.replace(/ /g, '+')}:wdth,wght@75,${w}`; return `family=${n.replace(/ /g, '+')}${w === 400 ? '' : `:wght@${w}`}` }).join('&')}&display=${display}`
function sheet(href: string): Promise<void> {
  if (document.querySelector(`link[href="${CSS.escape(href)}"]`)) return Promise.resolve()
  return new Promise<void>(done => {
    const link = document.createElement('link')
    link.rel = 'stylesheet'; link.href = href
    link.onload = () => done()
    link.onerror = () => { link.remove(); done() }
    document.head.appendChild(link)
  })
}
const families = new Map<string, Promise<void>>()
/** Fonts of the list, ready to draw `texts` with (10 seconds at most) */
export function loadFamilies(names: string[], texts: string[]): Promise<unknown> {
  const sample = `${[...new Set(texts.join('').replace(/\s/g, ''))].slice(0, 60).join('')}Ab5!?`
  const need = [...new Set(names)].filter(n => INFO.has(n))
  return Promise.race([Promise.all(need.map(n => {
    let p = families.get(n)
    if (!p) {
      p = sheet(cssOf([n], 'block')).then(() => document.fonts.load(`${cut(INFO.get(n)!)} 80px "${INFO.get(n)!.family ?? n}"`, sample)).then(() => {}, () => { families.delete(n) })
      families.set(n, p)
    }
    // (letters not asked for before come in their own file)
    return p.then(() => document.fonts.load(`${cut(INFO.get(n)!)} 80px "${INFO.get(n)!.family ?? n}"`, sample).catch(() => []))
  })), new Promise(r => setTimeout(r, 10_000))])
}
/** The dropdown's fonts, each shown in itself (letters as needed; 25 to a request) */
export function previewFonts(names: string[]) {
  for (let i = 0; i < names.length; i += 25) void sheet(cssOf(names.slice(i, i + 25), 'swap'))
}

const loaded = new Map<string, Promise<void>>()
function loadSet(k: string): Promise<void> {
  let p = loaded.get(k)
  if (!p) {
    const set = SETS[k], fonts = [...new Map(Object.values(set.fonts).map(f => [f.join(), f])).values()]
    p = new Promise<void>(done => {
      const link = document.createElement('link')
      link.rel = 'stylesheet'
      link.href = `https://fonts.googleapis.com/css2?${fonts.map(([f, w]) => `family=${f.replace(/ /g, '+')}${w === 400 ? '' : `:wght@${w}`}`).join('&')}&display=block`
      link.onload = () => done()
      link.onerror = () => { loaded.delete(k); link.remove(); done() }   // (offline: the next cover tries again)
      document.head.appendChild(link)
    // (the punctuation and digits too: they come in a file of their own, and fell back to a thin font)
    }).then(() => Promise.all(fonts.map(([f, w]) => document.fonts.load(`${w} 80px "${f}"`, `${set.sample}!?5A₹`).catch(() => []))))
      .then(() => {})
    loaded.set(k, p)
  }
  return p
}
/** Waits for the fonts these words need, 10 seconds at most */
export function loadFonts(texts: string[]): Promise<unknown> {
  const need = [...new Set(['en', ...texts.map(scriptOf)])]
  return Promise.race([Promise.all(need.map(loadSet)), new Promise(r => setTimeout(r, 10_000))])
}
