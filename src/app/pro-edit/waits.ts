// "wait", "aagu", "ruko", "nillu", "നിൽക്കൂ": a whole message that only asks us to wait. It makes nothing and costs nothing (services/proEditMore.ts).
// Every word of it must be one of these: something that says wait, and around it only a time, a politeness, "until I say go" or "I will upload
// my song". Anything else in it ("wait, make it 30 seconds") is a wish. "One minute" alone may be a length, so it is none.
import { OKS, bare } from './approves'

/** Says wait by itself */
const WAIT = [
  // (English)
  'wait', 'hold on', 'hang on', 'stop', 'stop it', 'stop this', 'stop now', 'stop the video', 'stop making it', 'stop making the video', 'cancel', 'cancel it', 'not yet', 'not now', 'later', 'give me a (?:minute|min|moment|second|sec)', 'just a (?:minute|min|moment|second|sec)',
  '(?:don t|dont|do not)(?: (?:start|go|begin|do|make|proceed))(?: (?:it|this|anything|the (?:video|edit)))?',
  // (Telugu)
  'a+gu', 'a+gandi', 'a+gava', 'a+gipo', 'a+gumu', 'wait (?:cheyyi|cheyi|chey|cheyandi|cheyyandi|cheyyu|cheyava)', 'a+pu', 'a+pandi', 'a+pey', 'a+peyi', 'a+peyandi', '(?:ippude|ippudu|ipude|ipudu) (?:vaddu|oddu)', '(?:(?:start|modalu) )?(?:cheyyaku|cheyaku|cheyyakandi|cheyakandi|cheyyoddu|cheyoddu|pettaku|pettakandi)', 'tarv?a?tha? (?:cheddam|cheyyi|cheyi|chey)',
  'ఆగు', 'ఆగండి', 'ఆగవా', 'ఆగుము', 'వెయిట్(?: (?:చెయ్యి|చేయి|చెయ్|చేయ్|చేయండి|చెయ్యండి))?', 'ఆపు', 'ఆపండి', 'ఆపేయ్', 'ఆపెయ్యి', 'ఆపేయండి', '(?:ఇప్పుడే|ఇప్పుడు) వద్దు', '(?:స్టార్ట్ )?(?:చెయ్యకు|చేయకు|చెయ్యకండి|చేయకండి|చెయ్యొద్దు|చేయొద్దు)', 'మొదలు ?(?:పెట్టకు|పెట్టకండి|పెట్టొద్దు)', 'తర్వాత (?:చేద్దాం|చెయ్యి|చేయి)',
  // (Hindi)
  'ruko', 'ruk', 'ruk ja', 'ruk jao', 'ruk jaao', 'ruk jaiye', 'rukiye', 'rukie', 'rukna', 'wait (?:karo|kar|kariye|kijiye)', 'int[ea]?zaa?r (?:karo|kar|kariye|kijiye)', 'th[ea]h?ro', 'theheriye', 'roko', 'rok do', 'rokiye', 'abhi (?:nahi|nahin|nai|mat)', '(?:(?:start|shuru|chalu) )?mat (?:karo|karna|kariye|banao|banana)', 'baad (?:mein|me|mai)(?: (?:karo|karna|karenge|banao))?',
  'रुको', 'रुक', 'रुक जा', 'रुक जाओ', 'रुक जाइए', 'रुकिए', 'रुकिये', 'रुकना', '(?:वेट|इंतजार|इन्तजार) (?:करो|कर|करिए|कीजिए|कीजिये)', 'वेट', 'ठहरो', 'ठहरिए', 'रोको', 'रोक दो', 'रोकिए', 'अभी (?:नहीं|नही|मत)', '(?:(?:शुरू|शुरु|स्टार्ट|चालू) )?मत (?:करो|करना|कीजिए|बनाओ|बनाना)', 'बाद (?:में|मे)(?: (?:करो|करना|करेंगे|बनाओ))?',
  // (Tamil)
  'nillu', 'nillunga', 'nillungal', 'nilu', 'nilunga', 'iru', 'irunga', 'irungal', 'iruda', 'poru', 'porunga', 'porungal', 'wait (?:pannu|pannunga|pannungal|pannuda)', 'ka+thiru', 'ka+thirunga', 'ka+thirungal', 'nirutt?hu', 'nirutt?hunga', '(?:ippo|ippa|ippodhu|ipo) (?:vendam|venam|venaam|vendaam)', '(?:start )?(?:panna+dh?e|panna+the|panna+dh?ee?nga|panna+thee?nga|seyya+dh?e|seiya+dh?e)', '(?:a+rambikka+dh?e|a+rambikka+the)', 'apparam (?:pannalam|pannu|pannunga)',
  'நில்லு', 'நில்லுங்க', 'நில்லுங்கள்', 'நில்', 'இரு', 'இருங்க', 'இருங்கள்', 'பொறு', 'பொறுங்க', 'பொறுங்கள்', 'வெயிட்(?: (?:பண்ணு|பண்ணுங்க|பண்ணுங்கள்))?', 'காத்திரு', 'காத்திருங்க', 'காத்திருங்கள்', 'நிறுத்து', 'நிறுத்துங்க', 'நிறுத்துங்கள்', '(?:இப்போ|இப்ப|இப்போது|இப்பொழுது) (?:வேண்டாம்|வேணாம்)', '(?:ஸ்டார்ட் )?(?:பண்ணாதே|பண்ணாதீங்க|பண்ணாதீர்கள்|பண்ண வேண்டாம்|செய்யாதே|செய்யாதீங்க|செய்யாதீர்கள்)', '(?:ஆரம்பிக்காதே|ஆரம்பிக்காதீங்க|தொடங்காதே|தொடங்காதீங்க|தொடங்காதீர்கள்)', 'அப்புறம் (?:பண்ணலாம்|பண்ணு|பண்ணுங்க)',
  // (Malayalam)
  'nill?k?ku+', 'nilku+', 'nilk', 'nilkk', 'nilkkoo', 'nilkoo', 'nikk?u?', 'nikkoo', 'nilkkuka', 'wait (?:cheyy|cheyyoo|cheyyuka|cheyyoo?)', 'ka+thirikk?u+', 'ka+thirikk?oo', 'ka+thirikkuka', 'nirth?u+', 'nirth?oo', 'nirthuka', 'nirthikko', '(?:ippo|ippol|ippozhu?) (?:venda|vendaa)', '(?:start )?(?:cheyyalle|cheyyaruthu|cheyyaruth|cheyyanda)', 'thudang(?:alle|aruthu|aruth|anda)', 'pinne (?:cheyyam|mathi)',
  'നിൽക്കൂ', 'നിൽക്കു', 'നിൽക്ക്', 'നിൽക്കുക', 'നിൽക്കണേ', 'നിക്ക്', 'നിക്കൂ', '(?:വെയ്റ്റ്|വെയിറ്റ്|വെയ്‌റ്റ്)(?: (?:ചെയ്യൂ|ചെയ്യു|ചെയ്യ്|ചെയ്യുക))?', 'കാത്തിരിക്കൂ', 'കാത്തിരിക്കു', 'കാത്തിരിക്ക്', 'കാത്തിരിക്കുക', 'നിർത്തൂ', 'നിർത്തു', 'നിർത്ത്', 'നിർത്തുക', '(?:ഇപ്പോൾ|ഇപ്പോ|ഇപ്പൊ|ഇപ്പൊൾ) വേണ്ട', '(?:സ്റ്റാർട്ട് )?(?:ചെയ്യരുത്|ചെയ്യല്ലേ|ചെയ്യണ്ട|ചെയ്യേണ്ട)', '(?:തുടങ്ങരുത്|തുടങ്ങല്ലേ|തുടങ്ങണ്ട|തുടങ്ങേണ്ട)', 'പിന്നെ (?:ചെയ്യാം|മതി)',
]
/** Changes nothing beside it */
const AROUND = [
  ...OKS, 'no', 'oh', 'hey', 'hi', 'please', 'pls', 'plz', 'bro', 'sir', 'dude', 'there', 'here', 'now', 'first', 'yet', 'just', 'for (?:me|now|my (?:go|ok|okay|yes|reply|answer|signal|word))', 'a (?:bit|little|while|little while|moment)', 'some ?time', 'thanks', 'thank you',
  '(?:a|one|two|five|ten|\\d{1,2}) (?:more )?(?:min|mins|minute|minutes)', '(?:a|one|two|few|a few|[1-5]|10) (?:more )?(?:sec|secs|second|seconds)', '(?:until|till|before|because|then|and|as|while)', 'i (?:ll |will )?(?:say|tell)(?: you)?(?: (?:go|ok|okay|yes|start|when|so|to (?:start|go)))?', 'i (?:am|m) (?:not ready|busy)',
  // (Telugu)
  'andi', 'ra', 'anna', 'garu', 'konc?h[ea]m', 'koddiga', 'kasta', 'ka+sepu', 'sepu', 'inka', 'ippude', 'ippudu', '(?:oka|okka|rendu|\\d{1,2}) (?:nimisham|nimishalu|nimushalu|nimusham|minute|minutes|min|sec|second)', '(?:nenu )?chepp(?:e|ey|ey ?|indaka|e) ?(?:varaku|daka|dhaka|antha varaku)', 'nenu chepp(?:ta|tha|tanu|thanu|esta)',
  'అండి', 'రా', 'అన్నా', 'కొంచెం', 'కొంచం', 'కొద్దిగా', 'కాస్త', 'కాసేపు', 'కొద్దిసేపు', 'సేపు', 'ఇంకా', 'ఇప్పుడే', 'ఇప్పుడు', 'ప్లీజ్', '(?:ఒక|ఒక్క|రెండు|\\d{1,2}) (?:నిమిషం|నిమిషాలు|నిముషం|సెకను|సెకండ్)', '(?:నేను )?చెప్పే ?(?:వరకు|దాకా)', 'నేను చెప్తా(?:ను)?',
  // (Hindi)
  'bhai', 'yaar', 'yar', 'ji', 'arre', 'are', 'arey', 'zara', 'jara', 'thoda', 'thodi der', 'kuch der', 'abhi', 'pehle', '(?:ek|do|\\d{1,2}) (?:minute|minat|min|sec|second)', 'jab tak (?:main|mai|mein) (?:na |nahi )?(?:bolu|bolun|kahu|kahun|bolta|bolti)(?: (?:nahi|na))?', 'tab tak', '(?:main|mai|mein) (?:bolunga|bolungi|bataunga|bataungi)',
  'भाई', 'यार', 'जी', 'अरे', 'जरा', 'थोडा', 'थोडी देर', 'कुछ देर', 'अभी', 'पहले', 'प्लीज', 'कृपया', '(?:एक|दो|\\d{1,2}) (?:मिनट|मिनिट|सेकंड|सेकेंड)', 'जब तक मैं (?:न|ना|नहीं) (?:बोलूं|कहूं)', 'तब तक', 'मैं (?:बोलूंगा|बोलूंगी|बताऊंगा|बताऊंगी)',
  // (Tamil)
  'da', 'di', 'konjam', 'konja neram', 'ippo', 'ippa', 'innum', 'mudhalla', '(?:oru|rendu|\\d{1,2}) (?:nimisham|nimidam|minute|min|sec|second)', '(?:naan|na|nan) (?:solra|sollura|sollum|solli?ra) ?(?:varaikkum|varaikum|varai|vara)', '(?:naan|na|nan) (?:solren|solluren)',
  'டா', 'கொஞ்சம்', 'கொஞ்ச நேரம்', 'சிறிது நேரம்', 'இப்போ', 'இப்ப', 'இன்னும்', 'ப்ளீஸ்', 'தயவுசெய்து', '(?:ஒரு|ரெண்டு|இரண்டு|\\d{1,2}) (?:நிமிஷம்|நிமிடம்|நிமிடங்கள்|செகண்ட்|நொடி)', 'நான் (?:சொல்ற|சொல்லுற|சொல்லும்) ?(?:வரைக்கும்|வரை)', 'நான் (?:சொல்றேன்|சொல்கிறேன்)',
  // (Malayalam)
  'chetta', 'onnu', 'onn', 'kurach', 'kurachu', 'kurachu neram', 'ippo', 'ippol', 'aadyam', '(?:oru|randu|\\d{1,2}) (?:minute|minut|minit|nimisham|min|sec|second)', '(?:njan|njaan|nan) (?:parayunnathu|parayunnath|parayunna|parayum) ?(?:vare|varey)', '(?:njan|njaan|nan) parayam',
  'ഒന്ന്', 'ഒന്നു', 'കുറച്ച്', 'കുറച്ചു', 'കുറച്ച് നേരം', 'കുറച്ചു നേരം', 'ഇപ്പോൾ', 'ഇപ്പോ', 'ഇപ്പൊ', 'പ്ലീസ്', 'ദയവായി', '(?:ഒരു|രണ്ട്|രണ്ടു|\\d{1,2}) (?:മിനിറ്റ്|മിനിട്ട്|മിനുട്ട്|നിമിഷം|സെക്കൻഡ്|സെക്കന്റ്)', 'ഞാൻ (?:പറയുന്നത്|പറയുന്നതു|പറയുന്ന|പറയും) ?(?:വരെ)', 'ഞാൻ പറയാം',
]
/** What they will do themselves meanwhile: upload, send, find or look at something of theirs */
const THING = '(?:song|songs|music|audio|track|file|clip|clips|video|videos|photo|photos|ga+na|paa?ta|paa?ttu?|sangeet)', UP = '(?:upload|add|send|attach|share)'
const OWN = [
  `(?:let me|(?:i|we)(?: (?:ll|will|am|m|am going to|want to|need to|have to|would like to))?) (?:first |just |quickly )?(?:upload|add|send|attach|share|give|bring|find|get|choose|pick|select|record|download)(?:ing)?(?: you)?(?: (?:a|an|the|my|own|one|another|new|some|more))* ${THING}(?: (?:first|now|soon|later|here))?`,
  '(?:let me|(?:i|we)(?: (?:ll|will|am|m|want to|need to|have to))?) (?:first |just )?(?:think|check|look|see|decide|confirm|upload|read)(?:ing)?(?: (?:it|this|about it|at it|the plan|again|once|first|now))*',
  `(?:my|the) (?:own )?${THING} (?:is|are) (?:still )?(?:uploading|coming|on the way|loading)`, `for (?:my|the) (?:own )?${THING}`, `i have (?:a|my|my own|my own) ${THING}`,
  // (in English letters: Telugu, Hindi, Tamil, Malayalam)
  `(?:nenu )?(?:(?:na|naa|oka|maa) )?(?:sontha )?${THING} (?:${UP} )?(?:chest(?:a|ha|anu|hanu|unna|unnanu)|chesth?(?:a|anu)|pampist(?:a|ha|anu|hanu)|ist(?:a|ha|anu|hanu)|ped(?:a|)th?(?:a|anu)|pettu?th?(?:a|anu)|chese ?(?:varaku|daka|dhaka)|pampe ?(?:varaku|daka))`,
  `(?:(?:main|mai|mein|me) )?(?:(?:apna|apni|mera|meri|ek|khud ka) )*${THING} (?:${UP} )?(?:(?:kar|bhej|de|daal|dal|laga)(?:ta|ti|unga|ungi| raha| rahi| deta| deti| dunga| dungi)|dunga|dungi)(?: (?:hu|hoon|hun|ho|hoo))?`,
  `(?:(?:naan|na|nan) )?(?:(?:en|ennoda|enoda|enga|oru) )*${THING} (?:${UP} )?(?:pan(?:ren|dren|nuren|nren|nren|raen|niduren|nidren|nitu irukken)|anu?p+u?(?:ren|raen|aren)|thar(?:en|aen)|poduren|podren)`,
  `(?:(?:njan|njaan|nan) )?(?:(?:ente|oru) )*${THING} (?:${UP} )?(?:cheyya(?:m|am|tte|ttey)|cheyyaam|cheyyunnu|cheyyunnundu|ayakk?a(?:m|am)|ayakkunnu|thara(?:m|am)|ida(?:m|am))`,
  // (their own letters)
  '(?:నేను )?(?:(?:నా|ఒక|మా) )?(?:సొంత )?(?:పాట|పాటని|పాటను|సాంగ్|సాంగ్‌ని|మ్యూజిక్|వీడియో|ఫోటో) (?:(?:అప్ ?లోడ్|యాడ్) )?(?:చేస్తా|చేస్తాను|చేస్తున్నా|చేస్తున్నాను|పంపిస్తా|పంపిస్తాను|పంపుతా|పంపుతాను|ఇస్తా|ఇస్తాను|పెడతా|పెడతాను|చేసే ?(?:వరకు|దాకా))',
  '(?:मैं )?(?:(?:अपना|अपनी|मेरा|मेरी|एक) )*(?:गाना|गीत|सॉन्ग|सांग|म्यूजिक|वीडियो|फोटो) (?:(?:अपलोड|ऐड|एड) )?(?:करता|करती|करूंगा|करूंगी|कर रहा|कर रही|भेजता|भेजती|भेजूंगा|भेजूंगी|भेज रहा|भेज रही|देता|देती|दूंगा|दूंगी|डालता|डालती|लगाता|लगाती)(?: (?:हूं|हू))?',
  '(?:நான் )?(?:(?:என்|என்னோட|எனது|ஒரு) )*(?:பாட்டு|பாட்டை|பாடல்|பாடலை|சாங்|மியூசிக்|வீடியோ|போட்டோ) (?:(?:அப்லோட்|அப்லோடு|ஆட்) )?(?:பண்றேன்|பண்ணுறேன்|பண்ணுகிறேன்|செய்கிறேன்|செய்றேன்|அனுப்புறேன்|அனுப்பறேன்|அனுப்புகிறேன்|தரேன்|தருகிறேன்|போடுறேன்|போடறேன்)',
  '(?:ഞാൻ )?(?:(?:എന്റെ|ഒരു) )*(?:പാട്ട്|പാട്ടു|സോങ്|സോങ്ങ്|മ്യൂസിക്|വീഡിയോ|ഫോട്ടോ) (?:(?:അപ്ലോഡ്|ആഡ്) )?(?:ചെയ്യാം|ചെയ്യുന്നു|ചെയ്യട്ടെ|അയക്കാം|അയയ്ക്കാം|തരാം|ഇടാം)',
]
// (the same tidying as the message's, letters only: the patterns keep their signs)
const piece = (s: string) => s.replace(/[\p{L}\p{M}\p{N}\u200b-\u200d]+/gu, w => /^[a-z\d]+$/i.test(w) ? w : bare(w))
const only = (list: string[]) => new RegExp(`^(?:${list.map(piece).join('|')})$`, 'u')
/** With a time beside it, it is about a shot: "hold 2 seconds" */
const ALONE = new Set(['hold', 'pause', 'hold it', 'pause it'])
const wait = only(WAIT), beside = only([...AROUND, ...OWN])

export function waits(message: string): boolean {
  const s = bare(message)
  if (!s || s.length > 160) return false
  if (ALONE.has(s.replace(/^please | please$/g, ''))) return true
  // (each place in the words once, so no message takes long: what can be reached, and with a "wait" on the way or not)
  const seen = new Set<number>(), todo: [number, boolean][] = [[0, false]]
  while (todo.length) {
    const [at, said] = todo.pop()!, key = at * 2 + Number(said)
    if (seen.has(key)) continue
    seen.add(key)
    if (at > s.length) { if (said) return true; continue }
    for (const [words, says] of [[wait, true], [beside, said]] as const) for (const end of ends(words, s, at)) todo.push([end + 1, said || says])
  }
  return false
}
/** Where a piece that begins here may end: at any of its words' ends */
function* ends(words: RegExp, s: string, at: number): Generator<number> {
  for (let to = s.indexOf(' ', at); ; to = s.indexOf(' ', to + 1)) {
    const end = to < 0 ? s.length : to
    if (words.test(s.slice(at, end))) yield end
    if (to < 0) return
  }
}
