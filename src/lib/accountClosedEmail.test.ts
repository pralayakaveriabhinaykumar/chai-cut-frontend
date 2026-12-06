import { test } from 'node:test'
import assert from 'node:assert/strict'
import { accountClosedEmail } from './accountEmails'
import { COMPANY } from './company'

// "Your Shortcut account and data are deleted" (user, 2026-12-05): built only, never sent here.
//   npx tsx --test src/lib/accountClosedEmail.test.ts
const at = new Date('2026-12-05T10:00:00+05:30')

test('the email says what was deleted, what is kept, and whom to write to', () => {
  const m = accountClosedEmail({ name: 'Ravi Kumar', email: 'ravi@gmail.com', deletedAt: at, base: 'https://shortcutapp.in' })
  assert.equal(m.subject, 'Your Shortcut account and data are deleted')
  for (const part of [m.html, m.text]) {
    assert.match(part, /Hi Ravi,/, 'greets by first name')
    assert.match(part, /ravi@gmail\.com/)
    assert.match(part, /5 December 2026/)
    assert.match(part, /What we deleted/)
    assert.match(part, /invoices and payment records, for 8 years/)
    assert.match(part, /can.t be undone/)
    assert.ok(part.includes(COMPANY.email), 'the support address')
    assert.ok(!/restore/i.test(part), 'no restore link: a deleted account can not come back')
  }
  assert.ok(m.html.includes('https://shortcutapp.in/apple-icon.png'), 'the logo from the site')
})

test('no name: a plain greeting', () => {
  const m = accountClosedEmail({ name: null, email: 'x@y.in', deletedAt: at, base: 'https://s.test' })
  assert.match(m.text, /^Hi,/)
})

test('a name or email with odd characters can not break the email', () => {
  const m = accountClosedEmail({ name: '<script>alert(1)</script>', email: 'a"b@x.in', deletedAt: at, base: 'https://s.test' })
  assert.ok(!m.html.includes('<script>'), 'no raw tags from the name')
  assert.ok(m.html.includes('a&quot;b@x.in'), 'the email is escaped')
})
