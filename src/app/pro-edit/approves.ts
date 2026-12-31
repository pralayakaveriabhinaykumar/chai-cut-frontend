// "ok", "sare", "start karo" typed under the plan is its button pressed. Only a whole message that is one of these: anything more is a wish.
const GO = ['ok', 'okay', 'okey', 'ok go', 'okay go', 'ok start', 'okay start', 'go', 'go ahead', 'ok go ahead', 'yes go ahead', 'go with your plan', 'go with the plan', 'go with it', 'start', 'start it', 'start now', 'yes start', 'do it', 'yes do it', 'ok do it', 'just do it', 'proceed', 'make it', 'yes make it', 'make the edit', 'make the video', 'looks good', 'sounds good',
  'sare', 'sarey', 'ok sare', 'sare cheyyi', 'sare cheyi', 'sare cheyandi', 'cheyyi', 'cheyi', 'cheyandi', 'cheyyandi', 'cheseyyi', 'cheseyandi', 'ok cheyyi', 'start cheyyi', 'start cheyi', 'start chey', 'start cheyandi', 'modalu pettu', 'modalupettu', 'modalu pettandi', 'kaanivvu', 'kanivvu',
  'సరే', 'ఓకే', 'చెయ్యి', 'చేయి', 'చేయండి', 'చెయ్యండి', 'చేసేయ్', 'చేసెయ్యి', 'చేసేయండి', 'సరే చెయ్యి', 'సరే చేయి', 'సరే చేయండి', 'సరే చెయ్యండి', 'స్టార్ట్ చెయ్యి', 'స్టార్ట్ చేయి', 'స్టార్ట్ చేయండి', 'మొదలు పెట్టు', 'మొదలుపెట్టు', 'మొదలు పెట్టండి', 'మొదలుపెట్టండి', 'కానివ్వు', 'కానివ్వండి',
  'theek hai', 'thik hai', 'theek h', 'thik h', 'theek hai karo', 'thik hai karo', 'theek hai start karo', 'haan karo', 'haan kar do', 'karo', 'kar do', 'kardo', 'start karo', 'start kar do', 'start kardo', 'shuru karo', 'shuru kar do', 'bana do', 'banao', 'banado', 'chalo karo',
  'ठीक है', 'ओके', 'करो', 'कर दो', 'हाँ करो', 'हां करो', 'हाँ कर दो', 'हां कर दो', 'ठीक है करो', 'शुरू करो', 'शुरू कर दो', 'शुरू कीजिए', 'स्टार्ट करो', 'स्टार्ट कर दो', 'बना दो', 'बनाओ']
/** (alone it may be the answer to a question on the plan) */
const YES = ['yes', 'yeah', 'yep', 'haan', 'haa', 'avunu', 'అవును', 'हाँ', 'हां']
const bare = (s: string) => s.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').replace(/^(?:please|pls|plz) | (?:please|pls|plz|bro|sir|andi)$/g, '').trim()
const go = new Set(GO.map(bare)), yes = new Set(YES.map(bare))
export const approves = (message: string): 'go' | 'yes' | null => { const s = bare(message); return go.has(s) ? 'go' : yes.has(s) ? 'yes' : null }
