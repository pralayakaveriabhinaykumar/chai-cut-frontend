// Agency access requests (user, 2026-12-02): Agency isn't bought, it's asked for. A signed-in person fills in what
// they need on the pricing page; it is saved, support@ gets it by email (Reply-To: them), and they get a short
// "we got it" email. Shortcut's team then gives the plan from the admin app (later). Pure: the fields, the checks
// and both emails, so the page, the server and the tests agree (agencyRequest.test.ts).

import { COMPANY } from './company'

/**
 * What Agency is, the same on the pricing page and the landing page (label, value): asked for, not bought, so no
 * numbers that aren't agreed yet — sized with each agency when it is set up
 */
export const AGENCY_FEATURES: Array<[string, string]> = [
  ['Credits', 'Sized to your volume'],
  ['Brand kits', 'One for each client'],
  ['Team', 'Share kits with your team'],
  ['Storage', 'Sized to your volume'],
  ['Priority exports', 'Yes'],
  ['GST invoice', 'Yes'],
  ['Set-up', 'Done with you'],
]
/** Where "Request Agency access" goes for someone signed out: sign up or in, then the pricing page with the form open */
export const AGENCY_SIGNUP_HREF = `/signup?callbackUrl=${encodeURIComponent('/pricing?agency=1')}`
export const AGENCY_SIGNIN_HREF = `/login?callbackUrl=${encodeURIComponent('/pricing?agency=1')}`

/** What we promise in the confirmation (user, 2026-12-02: "go with your example") */
export const AGENCY_REPLY_WITHIN = 'within 1 working day'

export const TEAM_SIZES = ['Just me', '2–5', '6–20', 'More than 20'] as const
export const CLIENT_COUNTS = ['1–5', '6–20', '21–50', 'More than 50'] as const
export const VIDEO_HOURS = ['Under 10 hours', '10–30 hours', '30–100 hours', 'More than 100 hours'] as const
export const START_WHEN = ['Right away', 'This month', 'Next 3 months', 'Just exploring'] as const

export interface AgencyRequestInput {
  company: string
  name: string
  phone: string
  whatsapp: boolean
  website: string
  teamSize: string
  clients: string
  videoHours: string
  clipsPerMonth: string
  languages: string
  startWhen: string
  message: string
}

export const EMPTY_AGENCY_REQUEST: AgencyRequestInput = {
  company: '', name: '', phone: '', whatsapp: true, website: '', teamSize: '', clients: '', videoHours: '', clipsPerMonth: '', languages: '', startWhen: '', message: '',
}

const MAX: Record<keyof AgencyRequestInput, number> = {
  company: 120, name: 80, phone: 20, whatsapp: 0, website: 200, teamSize: 20, clients: 20, videoHours: 30, clipsPerMonth: 20, languages: 120, startWhen: 30, message: 1500,
}

/** One line of text: trimmed, inner spaces squeezed, cut to its length (the message keeps its line breaks) */
const clean = (v: unknown, max: number, multiline = false) => {
  if (typeof v !== 'string') return ''
  const s = multiline ? v.replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n') : v.replace(/\s+/g, ' ')
  return s.trim().slice(0, max)
}
const oneOf = (v: string, list: readonly string[]) => (list.includes(v) ? v : '')

/**
 * The form's answers, cleaned, or what is wrong with them (field → message). Needed: the agency's name, a contact
 * name, a phone number, team size, clients and video hours. Choices outside their lists count as unanswered.
 */
export function checkAgencyRequest(raw: Record<string, unknown> | null | undefined):
  { ok: true; value: AgencyRequestInput } | { ok: false; errors: Partial<Record<keyof AgencyRequestInput, string>> } {
  const r = raw ?? {}
  const value: AgencyRequestInput = {
    company: clean(r.company, MAX.company),
    name: clean(r.name, MAX.name),
    phone: clean(r.phone, MAX.phone),
    whatsapp: r.whatsapp !== false,
    website: clean(r.website, MAX.website),
    teamSize: oneOf(clean(r.teamSize, MAX.teamSize), TEAM_SIZES),
    clients: oneOf(clean(r.clients, MAX.clients), CLIENT_COUNTS),
    videoHours: oneOf(clean(r.videoHours, MAX.videoHours), VIDEO_HOURS),
    clipsPerMonth: clean(r.clipsPerMonth, MAX.clipsPerMonth),
    languages: clean(r.languages, MAX.languages),
    startWhen: oneOf(clean(r.startWhen, MAX.startWhen), START_WHEN),
    message: clean(r.message, MAX.message, true),
  }
  const errors: Partial<Record<keyof AgencyRequestInput, string>> = {}
  if (value.company.length < 2) errors.company = 'Enter your agency or company name.'
  if (value.name.length < 2) errors.name = 'Enter your name.'
  const digits = value.phone.replace(/\D/g, '')
  if (digits.length < 7 || digits.length > 15 || /[^\d\s+()-]/.test(value.phone)) errors.phone = 'Enter a phone number we can reach you on.'
  if (!value.teamSize) errors.teamSize = 'Choose your team size.'
  if (!value.clients) errors.clients = 'Choose how many clients or brands you handle.'
  if (!value.videoHours) errors.videoHours = 'Choose roughly how much video a month.'
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, value }
}

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
const day = (d: Date) => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' })

/** The answers as label → value rows, in the form's order (what support reads) */
export function agencyRows(v: AgencyRequestInput, email: string): Array<[string, string]> {
  return [
    ['Agency / company', v.company],
    ['Contact', v.name],
    ['Email', email],
    ['Phone', `${v.phone}${v.whatsapp ? ' (WhatsApp)' : ''}`],
    ['Website / social', v.website || '—'],
    ['Team size', v.teamSize],
    ['Clients / brands', v.clients],
    ['Video a month', v.videoHours],
    ['Clips a month', v.clipsPerMonth || '—'],
    ['Languages', v.languages || '—'],
    ['Wants to start', v.startWhen || '—'],
  ]
}

const shell = (title: string, inner: string) => `<!DOCTYPE html>
<html><body style="margin:0;padding:0;background:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:36px 16px;">
  <table width="520" cellpadding="0" cellspacing="0" style="background:#ffffff;border:1px solid #e4e4e7;border-radius:14px;">
    <tr><td style="padding:32px 36px;">
      <p style="margin:0 0 6px;font-size:12px;letter-spacing:.06em;color:#71717a;">SHORTCUT</p>
      <h1 style="margin:0 0 16px;font-size:20px;color:#18181b;">${esc(title)}</h1>
      ${inner}
    </td></tr>
  </table>
</td></tr></table>
</body></html>`

/** To support@: everything they said, to reply to them straight away (the email's Reply-To is theirs) */
export function agencySupportEmail(v: AgencyRequestInput, email: string, at: Date, plan: string): { subject: string; html: string; text: string } {
  const rows = agencyRows(v, email)
  const subject = `Agency request: ${v.company} (${v.teamSize}, ${v.videoHours})`
  const table = rows.map(([k, val]) => `<tr><td style="padding:7px 0;border-top:1px solid #f0f0f2;font-size:13px;color:#71717a;width:150px;vertical-align:top;">${esc(k)}</td>
    <td style="padding:7px 0;border-top:1px solid #f0f0f2;font-size:14px;color:#18181b;">${esc(val)}</td></tr>`).join('')
  const html = shell('New Agency access request', `
      <p style="margin:0 0 16px;font-size:14px;color:#52525b;line-height:1.5;">Sent ${esc(day(at))} by a signed-in account on the ${esc(plan)} plan. Reply to this email to answer them.</p>
      <table width="100%" cellpadding="0" cellspacing="0">${table}</table>
      ${v.message ? `<p style="margin:18px 0 6px;font-size:13px;color:#71717a;">What they need</p>
      <p style="margin:0;font-size:14px;color:#18181b;line-height:1.55;white-space:pre-wrap;">${esc(v.message)}</p>` : ''}`)
  const text = [`New Agency access request, ${day(at)} (account on the ${plan} plan). Reply to this email to answer them.`, '',
    ...rows.map(([k, val]) => `${k}: ${val}`), ...(v.message ? ['', 'What they need:', v.message] : [])].join('\n')
  return { subject, html, text }
}

/** To them: we got it, and when they will hear from us */
export function agencyConfirmEmail(v: AgencyRequestInput, base: string): { subject: string; html: string; text: string } {
  const first = v.name.split(' ')[0]
  const subject = 'We got your Agency request'
  const html = shell(`Thanks, ${first}`, `
      <p style="margin:0 0 14px;font-size:14px;color:#3f3f46;line-height:1.6;">We got your request for the Agency plan for <b>${esc(v.company)}</b>. Someone from our team will get in touch ${AGENCY_REPLY_WITHIN} to set it up with you.</p>
      <p style="margin:0 0 22px;font-size:14px;color:#3f3f46;line-height:1.6;">Until then you can keep using Shortcut as you do now. Anything to add? Just reply to this email.</p>
      <a href="${esc(base)}/dashboard" style="display:inline-block;background:#0a0a0a;color:#fff;text-decoration:none;font-weight:600;font-size:14px;padding:11px 20px;border-radius:10px;">Open Shortcut</a>
      <p style="margin:24px 0 0;font-size:12px;color:#a1a1aa;">${esc(COMPANY.email)}</p>`)
  const text = [`Thanks, ${first}.`, '',
    `We got your request for the Agency plan for ${v.company}. Someone from our team will get in touch ${AGENCY_REPLY_WITHIN} to set it up with you.`, '',
    'Until then you can keep using Shortcut as you do now. Anything to add? Just reply to this email.', '', `${base}/dashboard`].join('\n')
  return { subject, html, text }
}
