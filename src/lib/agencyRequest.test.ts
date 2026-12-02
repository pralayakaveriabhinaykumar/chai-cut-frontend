import { test } from 'node:test'
import assert from 'node:assert/strict'
import { agencyConfirmEmail, agencySupportEmail, checkAgencyRequest, AGENCY_REPLY_WITHIN } from './agencyRequest'

const good = {
  company: '  Pixel   Media  ', name: 'Asha Rao', phone: '+91 98765 43210', whatsapp: true, website: 'pixel.example',
  teamSize: '6–20', clients: '21–50', videoHours: '30–100 hours', clipsPerMonth: '400', languages: 'Telugu, Hindi', startWhen: 'This month',
  message: 'We run 30 creator channels.\n\n\n\nNeed Telugu captions.',
}

test('a full answer is accepted, cleaned (spaces squeezed, at most two blank lines kept)', () => {
  const r = checkAgencyRequest(good)
  assert.ok(r.ok)
  if (!r.ok) return
  assert.equal(r.value.company, 'Pixel Media')
  assert.equal(r.value.message, 'We run 30 creator channels.\n\nNeed Telugu captions.')
  assert.equal(r.value.whatsapp, true)
})

test('what is needed is asked for, each with its own message; a choice not on the list counts as none', () => {
  const r = checkAgencyRequest({ company: 'X', name: '', phone: 'call me', teamSize: '1000', clients: '', videoHours: '' })
  assert.ok(!r.ok)
  if (r.ok) return
  assert.deepEqual(Object.keys(r.errors).sort(), ['clients', 'company', 'name', 'phone', 'teamSize', 'videoHours'])
  assert.ok(checkAgencyRequest({ ...good, phone: '12345' }).ok === false, 'too short a number')
  assert.ok(checkAgencyRequest({ ...good, phone: '+1 (415) 555-0100' }).ok, 'a foreign number with brackets is fine')
  assert.ok(checkAgencyRequest(null).ok === false)
  // optional ones can be empty
  assert.ok(checkAgencyRequest({ ...good, website: '', clipsPerMonth: '', languages: '', startWhen: '', message: '' }).ok)
})

test('support gets every answer, safe to read (no HTML from the form runs), with the account and the day', () => {
  const r = checkAgencyRequest({ ...good, company: 'Pixel <script>x</script>' })
  assert.ok(r.ok); if (!r.ok) return
  const m = agencySupportEmail(r.value, 'asha@pixel.example', new Date('2026-12-02T10:00:00+05:30'), 'Pro')
  assert.match(m.subject, /^Agency request: Pixel/)
  assert.match(m.subject, /6–20, 30–100 hours/)
  assert.ok(!m.html.includes('<script>'), 'escaped'); assert.match(m.html, /&lt;script&gt;/)
  for (const s of ['asha@pixel.example', '+91 98765 43210 (WhatsApp)', '21–50', '400', 'Telugu, Hindi', 'This month', 'Need Telugu captions', 'Pro plan', '2 December 2026']) {
    assert.ok(m.text.includes(s), s)
  }
})

test('their confirmation says it was received and when we reply', () => {
  const r = checkAgencyRequest(good); assert.ok(r.ok); if (!r.ok) return
  const m = agencyConfirmEmail(r.value, 'https://shortcutapp.in')
  assert.equal(m.subject, 'We got your Agency request')
  assert.match(m.text, /^Thanks, Asha\./)
  assert.ok(m.text.includes(AGENCY_REPLY_WITHIN))
  assert.ok(m.html.includes('https://shortcutapp.in/dashboard'))
})
