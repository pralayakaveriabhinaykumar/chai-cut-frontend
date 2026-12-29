/** A template names a font by its file; a text on a clip names it as the editor does. A name the export doesn't know draws plain Roboto */
export interface TextFont { font: string; italic?: boolean }

/** Files of fonts the editor doesn't offer for texts: the nearest one it does */
const NEAREST: Record<string, string> = {
  Bangers: 'Righteous', DMSerifDisplay: 'Playfair Display', FredokaOne: 'Fredoka One', GochiHand: 'Pacifico', InstrumentSerif: 'Playfair Display',
  KaushanScript: 'Pacifico', LilitaOne: 'Fredoka One', LuckiestGuy: 'Fredoka One', Merriweather: 'Playfair Display', SpaceMono: 'Space Grotesk',
}
const NAMES: Record<string, string> = {
  ArchivoBlack: 'Archivo Black', BarlowCondensed: 'Barlow Condensed', BebasNeue: 'Bebas Neue', DMSans: 'DM Sans', Exo2: 'Exo 2', FjallaOne: 'Fjalla One',
  PlayfairDisplay: 'Playfair Display', SpaceGrotesk: 'Space Grotesk',
}

export function editorFont(file: string): TextFont {
  const [name, cut = ''] = file.split('-')
  const script = /^NotoSans(\w+)$/.exec(name)
  const font = script ? `noto-sans-${script[1].toLowerCase()}` : NEAREST[name] ?? NAMES[name] ?? name
  return cut.includes('Italic') ? { font, italic: true } : { font }
}
