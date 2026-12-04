'use client'
// (wide windows: the simple look, like the editor's and the site's crash pages — no card, centred, with the screen's icon;
//  phones as before — user, 2026-12-04; AuthShell `simple`, .rc-* in app/auth.css)

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowRight, KeyRound } from 'lucide-react'
import { AuthShell, RECOVERY_BRAND } from '@/components/auth/AuthShell'
import { BackToSignIn, EmailField, Messages, SubmitButton } from '@/components/auth/fields'
import { AUTH } from '@/components/auth/strings'

/** Forgot password, in the auth card: the email → a reset code is sent → on to /reset-password */
export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('')
  const [loading, setLoading] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const t = AUTH.recovery.forgot
  // (from the sign-in form's "Forgot password?" or "Use a different email": what was typed there)
  useEffect(() => {
    const given = new URLSearchParams(window.location.search).get('email')
    if (given) setEmail(given)
  }, [])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true); setError(null)
    try {
      await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      })
      setSent(true)
    } catch {
      setError(AUTH.errors.network)
    } finally {
      setLoading(false)
    }
  }

  if (sent) {
    return (
      <AuthShell brand={RECOVERY_BRAND} simple>
        <div key="sent" className="auth-form">
          <span className="rc-icon rc-wide" aria-hidden="true"><KeyRound /></span>
      <div className="rc-phone"><BackToSignIn /></div>
          <h1>{t.sentTitle}</h1>
          <p className="auth-sub">{t.sentBody} <strong>{email}</strong>, {t.sentAfter}</p>
          <Link href={`/reset-password?email=${encodeURIComponent(email)}`} className="auth-submit">
            <span>{t.next}</span>
            <ArrowRight className="auth-submit-arrow" aria-hidden />
          </Link>
          <p className="auth-switch">
            <button type="button" onClick={() => setSent(false)}>{t.otherEmail}</button>
          </p>
        </div>
      </AuthShell>
    )
  }

  return (
    <AuthShell brand={RECOVERY_BRAND} simple>
      <form key="ask" className="auth-form" onSubmit={handleSubmit}>
        <span className="rc-icon rc-wide" aria-hidden="true"><KeyRound /></span>
      <div className="rc-phone"><BackToSignIn /></div>
        <h1>{t.title}</h1>
        <p className="auth-sub">{t.sub}</p>
        <EmailField id="forgot-email" value={email} onChange={setEmail} />
        <Messages error={error} />
        <SubmitButton busy={loading} label={t.submit} busyLabel={t.busy} />
        <p className="rc-alt rc-wide">Remembered it? <a href="/login">Sign in</a></p>
    </form>
    </AuthShell>
  )
}
