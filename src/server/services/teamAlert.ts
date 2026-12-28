/**
 * One line on the AI Team dashboard's activity (spec 015 T042/T043 alerts), when AGENTS_URL and
 * LOCAL_AGENT_TOKEN are set on this service; else console.error (the logs, which the crash agent reads).
 * Never throws, never waits more than 5 s. (The worker has the same: src/lib/spendGuard.ts alertTeam.)
 */
type Env = Record<string, string | undefined>

export async function alertTeam(text: string, env: Env = process.env, fetchImpl: typeof fetch = fetch, error: (m: string) => void = console.error): Promise<void> {
  const url = env.AGENTS_URL?.trim(), token = env.LOCAL_AGENT_TOKEN?.trim()
  if (!url || !token) { error(`[spend] ${text}`); return }
  try {
    const res = await fetchImpl(`${url.replace(/\/+$/, '')}/api/activity`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ who: 'Shortcut website (spend limits)', text }),
      signal: AbortSignal.timeout(5000),
    })
    if (!res.ok) error(`[spend] alert not taken (${res.status}): ${text}`)
  } catch (e) {
    error(`[spend] alert not sent (${e instanceof Error ? e.message : String(e)}): ${text}`)
  }
}
