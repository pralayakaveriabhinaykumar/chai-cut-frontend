// A new logo's colours on a kit (coloursForNewLogo): only colours nobody chose change.
// Run: npm run test:brand
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { brandCaptionStyleOn, cleanBrandKitData, coloursForNewLogo, DEFAULT_BRAND_KIT, logoKitColours, partnerColour, type BrandKitData } from './brandKit'

const kit = (colors: Partial<BrandKitData['colors']>, logoColours: string[] = []): BrandKitData =>
  ({ ...DEFAULT_BRAND_KIT, colors: { ...DEFAULT_BRAND_KIT.colors, ...colors }, logo: { ...DEFAULT_BRAND_KIT.logo, colours: logoColours } })
const RAINBOW = ['#ff9500', '#e8102d', '#e0119b', '#4cbb17', '#0a74d8']

test('a one-colour logo: its colour and a partner that reads beside it, not the app’s lime', () => {
  assert.deepEqual(logoKitColours(['#000000']), { main: '#000000', accent: '#ffffff' })
  assert.deepEqual(logoKitColours(['#FFFFFF']), { main: '#ffffff', accent: '#000000' })
  assert.equal(partnerColour('#ffd60a'), '#000000')
  assert.equal(partnerColour('#396478'), '#ffffff')
  assert.equal(logoKitColours([]), null)
})

test('a fresh kit takes the logo’s first two colours', () => {
  assert.deepEqual(coloursForNewLogo(kit({}), RAINBOW), { main: '#ff9500', accent: '#e8102d', extra: [], auto: true })
})

test('a second logo replaces colours the first logo gave (the bug: black apple, then rainbow apple)', () => {
  // (the older rule: black from the logo, the starting lime kept)
  assert.deepEqual(coloursForNewLogo(kit({ main: '#000000' }, ['#000000']), RAINBOW), { main: '#ff9500', accent: '#e8102d', extra: [], auto: true })
  // (this rule, or "Use logo colours")
  assert.deepEqual(coloursForNewLogo(kit({ main: '#000000', accent: '#ffffff' }, ['#000000']), RAINBOW), { main: '#ff9500', accent: '#e8102d', extra: [], auto: true })
  assert.deepEqual(coloursForNewLogo(kit({ main: '#ff9500', accent: '#e8102d' }, RAINBOW), ['#000000']), { main: '#000000', accent: '#ffffff', extra: [], auto: true })
})

test('colours the user picked stay', () => {
  assert.equal(coloursForNewLogo(kit({ main: '#123456' }), RAINBOW), null)
  assert.equal(coloursForNewLogo(kit({ main: '#000000', accent: '#abcdef' }, ['#000000']), RAINBOW), null, 'Secondary changed by hand')
  assert.equal(coloursForNewLogo(kit({ extra: ['#e63946'] }), RAINBOW), null, 'an extra colour added')
  assert.equal(coloursForNewLogo(kit({}), []), null, 'no colours read from the logo')
})

test('logo, Remove, then another logo: colours a logo gave are still replaced (the mark survives Remove and a save)', () => {
  const afterFirst = { ...kit({}, ['#000000']), colors: coloursForNewLogo(kit({}), ['#000000'])! }
  // Remove: the logo and its colours go; the kit's own colours and their mark stay — as the server keeps them
  const removed = cleanBrandKitData({ ...afterFirst, logo: { ...afterFirst.logo, path: null, colours: [] } })
  assert.equal(removed.colors.auto, true)
  assert.deepEqual(coloursForNewLogo(removed, RAINBOW), { main: '#ff9500', accent: '#e8102d', extra: [], auto: true })
})

test('a colour changed by hand: the mark goes, and a new logo leaves the colours', () => {
  const picked = cleanBrandKitData({ colors: { main: '#123456', accent: '#ffffff', extra: [], auto: false } })
  assert.equal(picked.colors.auto, undefined)
  assert.equal(coloursForNewLogo(picked, RAINBOW), null)
})

test('a logo’s kept original and crop (Adjust): only the user’s own upload, the crop inside the picture', () => {
  const U = 'u1'
  const kept = cleanBrandKitData({ logo: { path: `brand/${U}/cut.png`, source: { path: `brand/${U}/whole.png`, crop: { x: 0.1, y: 0.2, w: 0.5, h: 0.5, mirror: false } } } }, U)
  assert.deepEqual(kept.logo.source, { path: `brand/${U}/whole.png`, crop: { x: 0.1, y: 0.2, w: 0.5, h: 0.5, mirror: false } })
  assert.equal(cleanBrandKitData({ logo: { path: `brand/${U}/cut.png`, source: { path: 'brand/other/whole.png', crop: {} } } }, U).logo.source, null, 'someone else’s file')
  assert.equal(cleanBrandKitData({ logo: { path: null, source: { path: `brand/${U}/whole.png`, crop: {} } } }, U).logo.source, null, 'no logo: nothing kept')
  const odd = cleanBrandKitData({ logo: { path: `brand/${U}/cut.png`, source: { path: `brand/${U}/w.png`, crop: { x: 0.9, y: -1, w: 0.5, h: 9 } } } }, U).logo.source!.crop
  assert.deepEqual(odd, { x: 0.5, y: 0, w: 0.5, h: 1, mirror: false }, 'kept inside the picture')
})

test('caption font: a kit font wins; a kit look with no font draws English letters in the look’s own font', () => {
  const c = { ...DEFAULT_BRAND_KIT.captions, font: null, template: 'tpl:beast' }
  assert.equal(brandCaptionStyleOn({ ...c, font: 'BrandFont-x' }, { font: 'roboto', language: 'roman' }).font, 'BrandFont-x', 'kit font')
  assert.equal(brandCaptionStyleOn(c, { font: 'roboto', language: 'roman' }).font, null, 'Tenglish in Roboto: the look’s font')
  assert.equal(brandCaptionStyleOn(c, { font: 'noto-sans-telugu', language: 'roman' }).font, null, 'Tenglish in a Noto font: the look’s font')
  assert.equal(brandCaptionStyleOn(c, { font: 'Poppins', language: 'roman' }).font, 'Poppins', 'a font the user picked stays')
  assert.equal(brandCaptionStyleOn(c, { font: 'noto-sans-telugu', language: null }).font, 'noto-sans-telugu', 'Telugu letters keep their font')
  assert.equal(brandCaptionStyleOn({ ...c, template: null }, { font: 'roboto', language: 'roman' }).font, 'roboto', 'no look: unchanged')
})
