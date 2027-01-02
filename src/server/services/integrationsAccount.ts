// The integrations site (integrations.shortcutapp.in) keeps its own accounts, with the YouTube and Instagram data.
// An account deleted here is deleted there too, by email (Google: YouTube data goes within 7 days of a deletion).

type Opts = { env?: Record<string, string | undefined>; fetchImpl?: typeof fetch; waitMs?: number }

/**
 * Deletes the integrations account with this email. Throws (503) when it can't be reached after 3 tries, so an account is
 * never deleted here while its YouTube data stays there. Without ACCOUNT_DELETE_KEY (QA, a laptop) there is nothing to call.
 */
export async function deleteIntegrationsAccount(email: string, { env = process.env, fetchImpl = fetch, waitMs = 500 }: Opts = {}): Promise<void> {
  const key = env.ACCOUNT_DELETE_KEY?.trim(), base = env.INTEGRATIONS_URL?.trim().replace(/\/+$/, '')
  if (!key || !base) return
  let why = ''
  for (let i = 0; i < 3; i++) {
    if (i) await new Promise(r => setTimeout(r, waitMs * i))
    try {
      const res = await fetchImpl(`${base}/api/internal/accounts/delete`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        body: JSON.stringify({ email }),
        signal: AbortSignal.timeout(20_000),
      })
      if (res.ok) return
      why = `status ${res.status}`
    } catch (err) { why = (err as Error).name }
  }
  console.error('[account] the integrations account could not be deleted:', why)
  throw Object.assign(new Error('Your account could not be deleted just now. Please try again in a few minutes.'), { status: 503, expose: true })
}
