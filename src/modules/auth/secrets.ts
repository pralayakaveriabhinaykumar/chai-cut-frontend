/**
 * The site's secret, the newest first. To change it without signing anyone out: put the old value in AUTH_SECRET_OLD
 * and in NOTES_SECRET (deletedAccounts.ts), a new one in AUTH_SECRET, and take AUTH_SECRET_OLD away later: the phone
 * app is done after 2 hours (its access tokens last one), a browser once it has been used in between. New cookies and
 * tokens are always made with AUTH_SECRET.
 */
export const secrets = (env: Record<string, string | undefined> = process.env): string[] =>
  [env.AUTH_SECRET || env.NEXTAUTH_SECRET, env.AUTH_SECRET_OLD].filter((s): s is string => !!s?.trim())
