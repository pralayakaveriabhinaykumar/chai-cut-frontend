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
