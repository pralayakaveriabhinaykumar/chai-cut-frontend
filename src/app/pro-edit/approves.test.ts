import { test } from 'node:test'
import assert from 'node:assert/strict'
import { approves } from './approves'

test('a plain yes is the button, in Latin letters and their own', () => {
  for (const s of ['ok', 'OK!', ' Go ', 'go 👍', 'Yes, do it.', 'start', 'sare', 'Sare, cheyyi', 'cheyandi', 'theek hai', 'Theek hai.', 'start karo', 'ok please', 'సరే', 'చెయ్యి', 'సరే, చేయండి!', 'ठीक है', 'शुरू करो', 'बना दो']) assert.equal(approves(s), 'go', s)
  for (const s of ['yes', 'haan', 'avunu', 'అవును', 'हाँ']) assert.equal(approves(s), 'yes', s)
})
test('anything more is a wish', () => {
  for (const s of ['', '👍', 'no', 'ok but shorter', 'start with the beach', 'go faster', 'make it shorter', 'sare kani music vaddu', 'theek hai par gaana badlo', 'cheyyi kani fast ga', 'don\'t start', 'not ok', 'mat karo', 'cheyyaku', 'చెయ్యకు', 'मत करो', 'okay okay', 'good', 'yes 30 seconds']) assert.equal(approves(s), null, s)
})

const GO: Record<string, string[]> = {
  english: ['go', 'goooo', 'Go ❤️', 'go now', 'ok go', "let's go", 'go for it', 'you can start', 'you can go now', 'start now', 'I am ready, go', 'start the video', 'start editing', 'okkk', 'okay start bro', 'continue', 'begin'],
  telugu: ['sare', 'saree', 'sare start chey', 'ok cheyandi', 'start chesey', 'cheseyi', 'modalu pettu ra', 'sare andi', 'సరే స్టార్ట్ చెయ్యి', 'ఓకే చెయ్యి', 'చేసేయ్', 'చెయ్', 'ప్రారంభించు', 'సరే అండి'],
  hindi: ['theek hai', 'thik hai bhai', 'theek hai banao', 'chalu karo', 'shuru kijiye', 'ok kar do', 'kar dijiye', 'bana dijiye', 'ठीक है बनाओ', 'चालू करो', 'शुरू कीजिए', 'शुरु करो', 'कर दीजिए', 'बना दीजिए', 'ठीक है जी'],
  tamil: ['sari', 'seri', 'ok sari', 'sari pannu', 'pannunga', 'start pannu', 'seri start pannunga', 'pannalam', 'aarambi', 'aarambinga', 'pannu da', 'சரி', 'சரிங்க', 'ஓகே', 'பண்ணு', 'பண்ணுங்க', 'சரி பண்ணுங்கள்', 'செய்யுங்கள்', 'ஆரம்பி', 'ஆரம்பிங்க', 'தொடங்கு', 'தொடங்குங்கள்', 'ஸ்டார்ட் பண்ணுங்க'],
  malayalam: ['shari', 'sheri', 'ok sheri', 'cheyyu', 'cheytho', 'cheytholu', 'sheri cheyyu', 'start cheyyu', 'thudangikko', 'thudangu', 'ശരി', 'ഓക്കെ', 'ചെയ്യൂ', 'ചെയ്തോ', 'ചെയ്തോളൂ', 'ശരി ചെയ്യൂ', 'തുടങ്ങൂ', 'തുടങ്ങിക്കോ', 'തുടങ്ങിക്കോളൂ', 'സ്റ്റാർട്ട് ചെയ്യൂ'],
}
for (const [language, list] of Object.entries(GO)) test(`${language}: go`, () => { assert.deepEqual(list.filter(s => approves(s) !== 'go'), []) })
test('a bare yes in each language', () => { for (const s of ['yesss', 'avunu andi', 'haan ji', 'जी हाँ', 'aama', 'ஆமா', 'ஆமாம்', 'athe', 'അതെ']) assert.equal(approves(s), 'yes', s) })
test('near misses in each language', () => {
  for (const s of ['go slow', 'go to the beach first', 'start with me', 'go and shorter', 'sare kani short ga', 'cheyyi 30 seconds', 'cheyyoddu', 'start cheyyaku', 'theek nahi hai', 'shuru mat karo', 'chalu karo gaana', 'pannadhe', 'sari illa', 'sari aana paattu vendam', 'start pannadhe', 'பண்ணாதே', 'சரி இல்லை', 'சரி ஆனா சின்னதா', 'cheyyalle', 'sheri alla', 'sheri pakshe paattu venda', 'ചെയ്യരുത്', 'ശരിയല്ല', 'സ്റ്റാർട്ട് ചെയ്യല്ലേ', 'please', 'bro', 'ready made', 'start pannu 30 seconds']) assert.equal(approves(s), null, s)
})
