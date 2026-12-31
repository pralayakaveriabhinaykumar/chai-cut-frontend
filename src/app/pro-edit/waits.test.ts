import { test } from 'node:test'
import assert from 'node:assert/strict'
import { waits } from './waits'
import { approves } from './approves'

const WAIT: Record<string, string[]> = {
  english: ['wait', 'Wait!', 'wait...', 'waittt', 'WAIT PLEASE', 'pls wait', 'ok wait', 'no wait', 'wait bro', 'wait a minute', 'wait 2 min', 'wait 2 sec', 'hold on', 'hold on a sec', 'one sec, wait', 'stop', 'stop it', 'please stop', 'pause', 'not yet', 'not now', 'later', "don't start", 'dont start yet', 'don’t start now', 'do not start until I say go', "don't make it yet",
    'wait I will upload my song', "wait, I'll upload my song", 'wait i will add my own song first', 'wait, let me find a song', 'wait let me upload the song and then I will say go', 'wait for my song', 'wait till I upload my song', 'wait until i say go', 'wait for my go', "wait, I'm uploading my song", 'I will upload my song, wait', 'wait, my song is uploading', 'wait let me think', 'wait let me check it', 'stop the video', 'wait 🙏'],
  telugu: ['aagu', 'aagandi', 'agu', 'aaagu', 'aagu ra', 'konchem aagu', 'koncham aagandi', 'oka nimisham aagu', 'okka nimisham aagandi', 'aagu bro', 'wait cheyyi', 'wait chey', 'wait cheyandi', 'sare aagu', 'ippude vaddu', 'ippudu vaddu', 'start cheyyaku', 'inka start cheyyaku', 'aapu', 'aapandi', 'cheyyaku', 'aagu nenu naa song upload chesta', 'aagu, na paata pampistha', 'aagu nenu song upload chestanu', 'nenu cheppe varaku aagu', 'song upload chese varaku aagu',
    'ఆగు', 'ఆగండి', 'ఆగు!', 'కొంచెం ఆగు', 'ఒక్క నిమిషం ఆగండి', 'ఒక నిమిషం ఆగు', 'వెయిట్', 'వెయిట్ చెయ్యి', 'వెయిట్ చేయండి', 'ఆపు', 'ఇప్పుడే వద్దు', 'ఇంకా స్టార్ట్ చెయ్యకు', 'చెయ్యకు', 'ఆగు నేను నా పాట అప్‌లోడ్ చేస్తా', 'ఆగండి, నా పాట అప్లోడ్ చేస్తాను', 'నేను చెప్పే వరకు ఆగు'],
  hindi: ['ruko', 'ruk', 'ruk jao', 'rukiye', 'zara ruko', 'thoda ruko', 'ek minute ruko', 'ruko ek minute', 'ruko bhai', 'arre ruko', 'wait karo', 'intezaar karo', 'thehro', 'abhi nahi', 'abhi mat karo', 'abhi start mat karo', 'mat karo', 'baad mein', 'roko', 'rok do', 'ruko main apna gaana upload karta hoon', 'ruko, gana upload kar raha hu', 'ruko main song bhejta hu', 'jab tak main na bolu ruko',
    'रुको', 'रुकिए', 'रुकिये', 'रुक जाओ', 'ज़रा रुको', 'जरा रुको', 'एक मिनट रुको', 'थोड़ा रुको', 'वेट करो', 'इंतज़ार करो', 'इंतजार करो', 'अभी नहीं', 'अभी मत करो', 'मत करो', 'शुरू मत करो', 'बाद में', 'रोको', 'रुको मैं अपना गाना अपलोड करता हूँ', 'रुको, मैं गाना भेज रही हूं'],
  tamil: ['nillu', 'nillunga', 'konjam nillu', 'konjam iru', 'iru', 'irunga', 'oru nimisham iru', 'oru nimisham irunga', 'poru', 'konjam porunga', 'wait pannu', 'wait pannunga', 'konjam wait pannunga', 'kaathiru', 'niruthu', 'ippo vendam', 'ippo start pannadhe', 'start pannadheenga', 'iru naan en paattu upload panren', 'nillu, naan song upload pannuren', 'naan solra varaikkum wait pannu',
    'நில்லு', 'நில்லுங்க', 'நில்லுங்கள்', 'கொஞ்சம் நில்லு', 'கொஞ்சம் இரு', 'இருங்க', 'ஒரு நிமிஷம் இருங்க', 'ஒரு நிமிடம் பொறுங்கள்', 'வெயிட் பண்ணு', 'வெயிட் பண்ணுங்க', 'காத்திரு', 'நிறுத்து', 'இப்போ வேண்டாம்', 'ஸ்டார்ட் பண்ணாதே', 'நில்லு நான் என் பாட்டு அப்லோட் பண்றேன்'],
  malayalam: ['nilkku', 'nilku', 'nikku', 'onnu nilkku', 'oru minute nilkku', 'wait cheyyu', 'wait cheyy', 'kurachu wait cheyyu', 'kaathirikku', 'nirthu', 'ippo venda', 'ippol venda', 'start cheyyalle', 'thudangalle', 'cheyyaruthu', 'nilkku njan ente paattu upload cheyyam', 'wait cheyyu, njan song ayakkam', 'njan parayunnathu vare wait cheyyu',
    'നിൽക്കൂ', 'നില്‍ക്കൂ', 'നിൽക്ക്', 'നിക്ക്', 'ഒന്ന് നിൽക്കൂ', 'ഒരു മിനിറ്റ് നിൽക്കൂ', 'വെയ്റ്റ് ചെയ്യൂ', 'വെയിറ്റ്', 'കാത്തിരിക്കൂ', 'നിർത്തൂ', 'ഇപ്പോൾ വേണ്ട', 'തുടങ്ങരുത്', 'ചെയ്യരുത്', 'നിൽക്കൂ ഞാൻ എന്റെ പാട്ട് അപ്‌ലോഡ് ചെയ്യാം'],
}
const WISH: Record<string, string[]> = {
  english: ['', '👍', 'no', 'wait, make it 30 seconds', 'wait make it shorter', 'wait for the drop', 'wait for the beat, then cut', 'stop the music', 'stop at 30 seconds', 'hold the last frame', 'hold 2 seconds', 'pause on her face', 'no waiting', 'less waiting', "don't wait", 'one minute', '1 minute', 'a minute', '30 seconds', "wait, I want yellow captions", 'wait, use my song', 'wait i will add yellow captions', 'my song', 'I will upload my song', 'wait, no music', "don't start with the beach", "don't use the first clip", 'stop motion', 'later make it faster', 'make the plan and wait for my go', 'make a video of people waiting', 'i am waiting at the station', 'wait, start with the sea', 'waiter', 'the', 'ok', 'go'],
  telugu: ['aagu, 30 seconds cheyyi', 'aagu music vaddu', 'music vaddu', 'music aapu', 'vaddu', 'oka nimisham', 'oka nimisham video cheyyi', 'aagakunda cheyyi', 'captions cheyyaku', 'ఆగు, 30 సెకన్లు చెయ్యి', 'మ్యూజిక్ వద్దు', 'పాట ఆపు', 'ఆగకుండా చెయ్యి', 'ఒక నిమిషం'],
  hindi: ['ruko, 30 second ka banao', 'gaana mat karo', 'gaana roko', 'ruko gaana badlo', 'ek minute', 'ek minute ka banao', 'nahi', 'bina ruke', 'captions mat lagao', 'रुको, 30 सेकंड का बनाओ', 'गाना बदलो', 'एक मिनट', 'गाना रोको', 'नहीं'],
  tamil: ['nillu, 30 seconds pannu', 'paattu vendam', 'paattu niruthu', 'vendam', 'oru nimisham', 'innum vegama pannu', 'நில்லு, 30 நொடி பண்ணு', 'பாட்டு வேண்டாம்', 'ஒரு நிமிடம்', 'நிறுத்தாமல் பண்ணு'],
  malayalam: ['nilkku, 30 second aakku', 'paattu venda', 'venda', 'oru minute', 'paattu maattu', 'നിൽക്കൂ, 30 സെക്കൻഡ് ആക്കൂ', 'പാട്ട് വേണ്ട', 'പാട്ട് മാറ്റൂ', 'ഒരു മിനിറ്റ്'],
}
for (const [language, list] of Object.entries(WAIT)) test(`${language}: only "wait" is a wait, and never a go`, () => {
  assert.deepEqual(list.filter(s => !waits(s)), []); assert.deepEqual(list.filter(s => approves(s)), [])
})
for (const [language, list] of Object.entries(WISH)) test(`${language}: with anything more it is a wish`, () => { assert.deepEqual(list.filter(waits), []) })
test('a long message is answered at once', () => {
  const t = performance.now()
  assert.equal(waits('wait a minute please '.repeat(400) + 'shorter'), false); assert.equal(waits('ok '.repeat(35) + 'x'), false)
  assert.ok(performance.now() - t < 100)
})
