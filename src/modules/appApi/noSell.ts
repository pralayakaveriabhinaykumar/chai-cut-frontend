/**
 * The phone app sells nothing until in-app purchase is added (plan stage 8; App Store rule 3.1.1, Google Play's
 * payments rule): every message the app API sends loses what sells in it ("…, or upgrade for more space", "Start with
 * the ₹49 Trial pack…"). Taken from the website's lib/storeApp.ts (the iPhone web-app work), with its tests.
 */

// A clause that sells, inside a sentence: ", or upgrade for more space", " or upgrade"
const SELLING_CLAUSE = /,?\s+or\s+(?:get\s+more\s+[^.,;]*?\s+with\s+a\s+bigger\s+plan|upgrade[^.,;]*|top\s+up[^.,;]*|choose\s+a\s+plan[^.,;]*|buy\s+[^.,;]*credits[^.,;]*)(?=[.!;]|$)/gi
// A sentence that sells, whatever else it says
const SELLING_WORDS = /\b(?:upgrade|top\s*up|top-up|choose\s+a\s+plan|pick\s+a\s+plan|bigger\s+plan|trial\s+pack|buy\s+(?:more\s+)?credits|get\s+(?:more\s+)?credits|see\s+plans|renew\s+(?:your|the)?\s*plan|start\s+(?:your\s+|the\s+)?trial)\b/i

/** Said instead when everything in a message was about buying */
export const NOT_INCLUDED = 'This isn’t included in your account right now.'

/**
 * A message without what sells in it, for the iPhone app: the clause ("…, or upgrade for more space") goes,
 * then any sentence still about buying. Nothing left: NOT_INCLUDED.
 *   "This needs 30 credits and you have 4. Top up or upgrade to continue." → "This needs 30 credits and you have 4."
 */
export function noSell(message: string): string {
  if (!message) return message
  const trimmed = message.replace(SELLING_CLAUSE, '')
  const sentences = trimmed.match(/[^.!?]+[.!?]*\s*/g) ?? [trimmed]
  const kept = sentences.filter(s => !SELLING_WORDS.test(s)).join('').trim()
  return kept || NOT_INCLUDED
}
