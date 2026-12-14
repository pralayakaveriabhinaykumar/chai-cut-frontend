// (14 Dec, user: "dont add the emojis anywhere") Hook titles never carry an emoji. Every pictograph, flag, skin tone,
// tag, keycap and variation selector goes; a joiner (ZWJ) goes too unless it sits next to an Indian letter (there it is
// part of the spelling, e.g. a Hindi half letter). Spaces are tidied.
const EMOJI = /\p{Extended_Pictographic}|[\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\u{E0000}-\u{E007F}︎️⃣]|(?<![ऀ-ൿ])‍|‍(?![ऀ-ൿ])/gu

export function noEmoji(s: string): string {
  return s.replace(EMOJI, ' ').split(/\s+/).filter(Boolean).join(' ')
}
