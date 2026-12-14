// The hook title in the editor (14 Dec): which version is shown, and how it is laid out on the hook.
import { noEmoji } from './noEmoji'

/** 'native': the speaker's own script (Telugu, Hindi, …) · 'hybrid': all in English letters (Tenglish / Hinglish) */
export type HookTitleScript = 'native' | 'hybrid'

/** The title in the script picked (hybrid with no roman version: the title as written). Never an emoji */
export function hookTitleIn(t: { text: string; roman: string | null }, script: HookTitleScript): string {
  return noEmoji(script === 'hybrid' && t.roman ? t.roman : t.text)
}

/** A title as it is put on the hook: one line up to 4 words, else two (the first the longer half) */
export function hookTitleLines(title: string): string {
  const words = noEmoji(title).split(' ').filter(Boolean)
  if (words.length <= 4) return words.join(' ')
  const half = Math.ceil(words.length / 2)
  return `${words.slice(0, half).join(' ')}\n${words.slice(half).join(' ')}`
}
