import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

// Agency access requests (user, 2026-12-02): saved, emailed to support@ (Reply-To: them), confirmed to them; one
// open at a time. Real Postgres, the mailer a stand-in:
//   DATABASE_URL=… npx tsx --test src/server/services/agencyRequests.test.ts
const HAS_DB = !!process.env.DATABASE_URL
const opts = { skip: HAS_DB ? false : 'DATABASE_URL not set' }

let sql: typeof import('@/lib/db').default
let agency: typeof import('./agencyRequests')
const users: string[] = []
type Mail = { to: string; subject: string; text: string; replyTo?: string }
let mails: Mail[] = []
let failSupport = false
const send = async (to: string, m: { subject: string; html: string; text: string }, o?: { replyTo?: string }) => {
  if (failSupport && to === 'support@shortcutapp.in') throw new Error('Resend down')
  mails.push({ to, subject: m.subject, text: m.text, replyTo: o?.replyTo })
}
const answers = {
  company: 'Pixel Media', name: 'Asha Rao', phone: '+91 98765 43210', whatsapp: true, website: '', teamSize: '6–20', clients: '21–50',
  videoHours: '30–100 hours', clipsPerMonth: '', languages: 'Telugu', startWhen: 'Right away', message: 'Hello',
}
async function user() {
  const email = `agency-${Math.random().toString(36).slice(2)}@example.test`
  const [u] = await sql<{ id: string }[]>`INSERT INTO users (email, plan) VALUES (${email}, 'creator') RETURNING id`
  users.push(u.id)
  return { id: u.id, email }
}
const rows = (id: string) => sql<{ status: string; emailed_at: Date | null; answers: { company: string } }[]>`SELECT status, emailed_at, answers FROM agency_requests WHERE user_id = ${id}`

before(async () => {
  if (!HAS_DB) return
  sql = (await import('@/lib/db')).default
  agency = await import('./agencyRequests')
})
after(async () => {
  if (!HAS_DB) return
  if (users.length) {
    await sql`DELETE FROM agency_requests WHERE user_id = ANY(${users})`
    await sql`DELETE FROM users WHERE id = ANY(${users})`
  }
  await sql.end({ timeout: 2 })
})

test('a request is saved, support@ gets it (Reply-To: them), and they get a confirmation', opts, async () => {
  mails = []
  const u = await user()
  assert.equal(await agency.openAgencyRequest(u.id), null)
  const r = await agency.createAgencyRequest(u, answers, send, 'https://shortcutapp.in')
  assert.equal(r.status, 'new')
  const [row] = await rows(u.id)
  assert.equal(row.answers.company, 'Pixel Media'); assert.ok(row.emailed_at)
  const toSupport = mails.find(m => m.to === 'support@shortcutapp.in')!
  assert.ok(toSupport, 'support got it'); assert.equal(toSupport.replyTo, u.email)
  assert.match(toSupport.subject, /Pixel Media/); assert.ok(toSupport.text.includes(u.email)); assert.ok(toSupport.text.includes('Pro plan'))
  const toThem = mails.find(m => m.to === u.email)!
  assert.equal(toThem.subject, 'We got your Agency request')
  assert.ok((await agency.openAgencyRequest(u.id))?.createdAt)
})

test('one open request at a time: a second is refused saying when the first was sent; once it is done, another can be sent', opts, async () => {
  const u = await user()
  await agency.createAgencyRequest(u, answers, send, 'x')
  await assert.rejects(agency.createAgencyRequest(u, answers, send, 'x'), (e: { status?: number; message?: string }) => e.status === 409 && /already sent a request on/.test(e.message ?? ''))
  await sql`UPDATE agency_requests SET status = 'done' WHERE user_id = ${u.id}`
  assert.equal(await agency.openAgencyRequest(u.id), null)
  await agency.createAgencyRequest(u, answers, send, 'x')
  assert.equal((await rows(u.id)).length, 2)
})

test('two at the same moment (two tabs): only one is kept', opts, async () => {
  const u = await user()
  const results = await Promise.allSettled([agency.createAgencyRequest(u, answers, send, 'x'), agency.createAgencyRequest(u, answers, send, 'x')])
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  assert.equal((await rows(u.id)).length, 1)
})

test('missing answers: 400 with each field; nothing saved or sent', opts, async () => {
  mails = []
  const u = await user()
  await assert.rejects(agency.createAgencyRequest(u, { ...answers, phone: '', teamSize: '' }, send, 'x'),
    (e: { status?: number; fields?: Record<string, string> }) => e.status === 400 && !!e.fields?.phone && !!e.fields?.teamSize)
  assert.equal((await rows(u.id)).length, 0); assert.equal(mails.length, 0)
})

test('the spam trap filled in: answered as sent, nothing kept or emailed', opts, async () => {
  mails = []
  const u = await user()
  const r = await agency.createAgencyRequest(u, { ...answers, fax: 'http://spam.example' }, send, 'x')
  assert.equal(r.status, 'new')
  assert.equal((await rows(u.id)).length, 0); assert.equal(mails.length, 0)
})

test('the email to support@ failing loses nothing: the request is kept (not marked emailed), they still get theirs', opts, async () => {
  mails = []; failSupport = true
  try {
    const u = await user()
    await agency.createAgencyRequest(u, answers, send, 'x')
    const [row] = await rows(u.id)
    assert.equal(row.status, 'new'); assert.equal(row.emailed_at, null)
    assert.ok(mails.some(m => m.to === u.email))
  } finally { failSupport = false }
})

test('at most 3 requests a day from one account (closed ones count too)', opts, async () => {
  const u = await user()
  for (let i = 0; i < 3; i++) {
    await agency.createAgencyRequest(u, answers, send, 'x')
    await sql`UPDATE agency_requests SET status = 'declined' WHERE user_id = ${u.id}`
  }
  await assert.rejects(agency.createAgencyRequest(u, answers, send, 'x'), (e: { status?: number }) => e.status === 429)
})
