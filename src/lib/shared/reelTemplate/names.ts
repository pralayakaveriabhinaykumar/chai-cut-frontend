/**
 * The only style names a template made from a reel may hold: each is one our editor and export already draw
 * (spec 014, FR-07). reelNames.test.ts checks them against the files the export uses.
 */
export const REEL_LAYOUTS = ['full', 'split', 'three', 'framed'] as const
export type ReelLayout = typeof REEL_LAYOUTS[number]

/** The transitions the editor offers: TRANSITION_KINDS without the hook engine's own five */
export const REEL_TRANSITIONS: readonly string[] = [
  'cut', 'fade', 'wipe', 'fadeblack', 'fadewhite', 'slideleft', 'slideup', 'zoomin', 'circleopen', 'slideright', 'slidedown',
  'smoothleft', 'hblur', 'radial', 'pixelize', 'swipeup', 'velocity', 'zoomout', 'shake', 'glitch', 'flare', 'spin', 'warp',
  'redleak', 'filmburn', 'softburn', 'spinframe', 'speedlines', 'sparks', 'filmroll', 'oldfilm', 'digital', 'pixelring', 'dotring',
]

/** How a text comes in (text_style.py) */
export const REEL_TEXT_ANIMATIONS: readonly string[] = [
  'none', 'fade', 'pop', 'zoom-in', 'zoom-out', 'blur', 'slide', 'slide-down', 'slide-left', 'slide-right', 'drop', 'bounce',
  'typewriter', 'wipe', 'spin', 'flicker', 'glitch',
]

/** Text fonts, as their files are named (src/python/fonts) */
export const REEL_FONTS: readonly string[] = [
  'Anton-Regular', 'ArchivoBlack-Regular', 'Bangers-Regular', 'BarlowCondensed-Bold', 'BebasNeue-Regular',
  'DMSans-Bold', 'DMSerifDisplay-Italic', 'Exo2-Bold', 'FjallaOne-Regular', 'FredokaOne-Regular', 'GochiHand-Regular',
  'InstrumentSerif-Italic', 'InstrumentSerif-Regular', 'Inter-Bold', 'KaushanScript-Regular', 'Lato-Bold',
  'LilitaOne-Regular', 'LuckiestGuy-Regular', 'Merriweather-Bold', 'Merriweather-BoldItalic', 'Montserrat-Black',
  'Montserrat-Bold', 'Montserrat-ExtraBoldItalic', 'NotoSansBengali-Bold', 'NotoSansBengali-ExtraBold',
  'NotoSansBengali-Regular', 'NotoSansDevanagari-Bold', 'NotoSansDevanagari-ExtraBold', 'NotoSansDevanagari-Regular',
  'NotoSansKannada-Bold', 'NotoSansKannada-ExtraBold', 'NotoSansKannada-Regular', 'NotoSansMalayalam-Bold',
  'NotoSansMalayalam-ExtraBold', 'NotoSansMalayalam-Regular', 'NotoSansTamil-Bold', 'NotoSansTamil-ExtraBold',
  'NotoSansTamil-Regular', 'NotoSansTelugu-Bold', 'NotoSansTelugu-ExtraBold', 'NotoSansTelugu-Regular', 'Nunito-Bold',
  'Oswald-Bold', 'Outfit-Bold', 'Pacifico-Regular', 'PlayfairDisplay-Bold', 'Poppins-Bold', 'Poppins-ExtraBold',
  'Poppins-Regular', 'Raleway-Bold', 'Righteous-Regular', 'Roboto-Bold', 'Roboto-Regular', 'Rubik-Bold', 'Sora-Bold',
  'SpaceGrotesk-Bold', 'SpaceMono-Bold', 'Ubuntu-Bold',
]

/** Caption styles (caption_templates.json) */
export const REEL_CAPTION_STYLES: readonly string[] = [
  'tpl:beast', 'tpl:hormozi-green', 'tpl:ali', 'tpl:iman', 'tpl:viral-pop', 'tpl:podcast', 'tpl:hype',
  'tpl:fade-words', 'tpl:gamer', 'tpl:lime-box', 'tpl:bubble', 'tpl:big-italic', 'tpl:spotlight', 'tpl:impact',
  'tpl:sunshine', 'tpl:duo', 'tpl:cyan', 'tpl:alert', 'tpl:bold-yellow', 'tpl:retro', 'tpl:fresh', 'tpl:ugc',
  'tpl:bigword', 'tpl:headline', 'tpl:comic', 'tpl:punch', 'tpl:toxic', 'tpl:big-one', 'tpl:clean', 'tpl:speed',
  'tpl:italic', 'tpl:tall', 'tpl:sunny', 'tpl:weights', 'tpl:storybook', 'tpl:blush', 'tpl:cartoon', 'tpl:code',
  'tpl:breaking', 'tpl:newspaper', 'tpl:label', 'tpl:blackout', 'tpl:pink-chip', 'tpl:aqua-chip', 'tpl:red-chip',
  'tpl:royal-chip', 'tpl:editorial', 'tpl:green-chip', 'tpl:marker', 'tpl:soft-glow', 'tpl:neon-green', 'tpl:neon-red',
  'tpl:neon-yellow', 'tpl:lime-glow', 'tpl:arcade', 'tpl:sunset', 'tpl:signature', 'tpl:glow-script', 'tpl:emphasis',
  'tpl:romance', 'tpl:script', 'tpl:stack-serif', 'tpl:stack-bold', 'tpl:pink-stack', 'tpl:shout', 'tpl:stack-script',
  'tpl:cr-behind-bold', 'tpl:cr-behind-serif', 'tpl:cr-invert', 'tpl:cr-center-stack', 'tpl:cr-corners-gold',
  'tpl:cr-corners', 'tpl:cr-teleprompter', 'tpl:cr-serif-pop', 'tpl:cr-subtitle', 'tpl:cr-scribble',
]
