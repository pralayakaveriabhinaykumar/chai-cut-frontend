# Cloudflare in front of the website (spec 015, stage 5, T070)

Status: **written, not applied.** Nothing here changes by itself: the owner applies it in the Cloudflare
dashboard on the owner's word, QA domain first, then live. The Singapore move and the editor split are not
part of this page.

What it gives: pages and static files served from a Cloudflare city near the visitor (Mumbai / Chennai /
Delhi for India), HTTP/3, a firewall and per-address rate limits in front of Railway. Only **public**
pages are ever cached; every signed-in page, every API call and every page seen by a signed-in browser
goes to the website as today.

## 0. Before switching the DNS to orange (proxied)

1. Deploy the website with `BEHIND_CLOUDFLARE=on` **at the same time** as the DNS goes orange (not before:
   with the switch on and no Cloudflare, nothing changes either, so before is also safe; after is not).
   Why: behind Cloudflare, Railway's `X-Real-IP` is a Cloudflare edge address shared by thousands of
   visitors, so the sign-in limits per address (`src/modules/auth/limits.ts` `clientIp`) would lock out
   everyone on that edge. With the switch on, the visitor's own address comes from `CF-Connecting-IP`,
   believed only when the request really came from a Cloudflare address (`src/lib/cloudflareIp.ts`).
   Check the address list in that file against https://www.cloudflare.com/ips/ first.
2. SSL/TLS mode **Full (strict)** (Railway has a valid certificate). Always Use HTTPS: on. Minimum TLS 1.2.
3. Speed: **HTTP/3 (with QUIC): on.** 0-RTT: off (it can replay POSTs). Rocket Loader: **off** (it rewrites
   the site's scripts). Auto Minify: off (Next already minifies). Brotli: on.
4. Network: WebSockets on (harmless); nothing else needed for live updates (below).

## 1. Cache rules (Caching → Cache Rules), in this order

The public pages come from `src/lib/publicPaths.ts` `PUBLIC_PATHS`. `src/lib/cloudflareDoc.test.ts`
fails when that list and the rule below differ, so a new public page is never forgotten (and a signed-in
area is never added here by mistake).

**Rule 1: Never cache (bypass).** Expression:

```
(starts_with(http.request.uri.path, "/api/"))
or (http.cookie contains "authjs.session-token")
or (http.cookie contains "sc_launch_preview")
or (http.request.uri.query contains "preview=")
or (http.request.method ne "GET" and http.request.method ne "HEAD")
```

Action: **Bypass cache.** Why each line: the API answers per account; a signed-in browser carries
`authjs.session-token` (also `__Secure-authjs.session-token` and its `.0`, `.1` pieces — all contain the text),
and `/` sends it on to /dashboard, so it must reach the website; `sc_launch_preview` and `?preview=` are the
launch countdown's preview key (`src/lib/launchGate.ts`).

**Rule 2: Next's built files.** Expression:

```
(starts_with(http.request.uri.path, "/_next/static/"))
```

Action: Eligible for cache; Edge TTL **use cache-control header from origin** (Next sends
`public, max-age=31536000, immutable`: each file name carries its build hash). Browser TTL: respect origin.
The public folder's own headers (`/mascot/`, `/scenes/`, `/caption-fonts/`, `next.config.ts`) are also
respected by Cloudflare's default caching of static file types; no rule needed.

**Rule 3: Public pages.** Expression (the exact paths, nothing under them):

```
(http.request.uri.path in {"/" "/pricing" "/refunds" "/privacy" "/terms" "/support" "/delete-account" "/launch"})
```

Action: Eligible for cache; Edge TTL **ignore cache-control header and use this TTL: 5 minutes** (Next sends
`no-store` for these pages, so they would otherwise never be cached); Browser TTL **respect origin**
(the browser keeps nothing, only Cloudflare does); Cache key: default (query string included).
Five minutes: a price or text change on these pages shows within 5 min without a purge; purge
`/pricing` by URL after a price change if it must show at once.

Safe by construction:
- these pages hold no account data in their HTML (the root layout reads no session; /pricing reads the
  signed-in state, credits and currency in the browser, through the API, which Rule 1 never caches);
- Cloudflare never caches a response that sets a cookie (`Set-Cookie`), so the launch-preview redirect
  is never cached;
- every other address (dashboard, editor, videos, settings, billing, brand, guide, sign-in pages) is HTML
  Cloudflare does not cache by default: no rule touches them.

Not cached on purpose: the sign-in pages (`/login` and the others in `AUTH_PAGES`): they send a signed-in
browser on to the dashboard; caching them gains little.

## 2. Live updates (server-sent events) through Cloudflare

`GET /api/events` (LIVE_UPDATES=on) is a long response of type `text/event-stream`. Cloudflare passes it
through as it comes (Rule 1 bypasses the cache; the response says `Cache-Control: no-cache, no-store,
no-transform`, so it is never compressed or held back). Cloudflare closes a proxied connection that sends
nothing for 100 s: the stream sends a ping every 15 s, and ends itself after 10 min (the tab opens a new
one). If a proxy ever holds the stream back anyway, the tab notices within 30 s and goes back to polling.

## 3. Firewall (Security → WAF)

1. **Managed rules**: Cloudflare Managed Ruleset on (Pro plan and up; on Free, the Free Managed Ruleset is
   on by itself). Leave OWASP core set in "log" for a week first: it has false positives on JSON bodies.
2. **Skip rule** before everything else, for callers that are not browsers (so no challenge ever reaches them):
   ```
   (http.request.uri.path eq "/api/billing/webhook")
   or (starts_with(http.request.uri.path, "/api/app/v1/"))
   ```
   Action: Skip → all remaining custom rules, rate limiting rules, Bot Fight Mode / Super Bot Fight Mode,
   managed rules (Razorpay's webhook and the phone app must never get a challenge page).
3. **Bot Fight Mode**: on only with the skip rule above in place (on Free, Bot Fight Mode can't be skipped by a
   rule: then leave it **off**, it would break the Razorpay webhook and the app).
4. **Block** what is never ours:
   ```
   (http.request.uri.path contains "/wp-" or http.request.uri.path contains ".php" or http.request.uri.path contains "/.env" or http.request.uri.path contains "/.git")
   ```
   Action: Block.
5. No country blocks (customers abroad pay in dollars since 30 Nov).

## 4. Rate limits (Security → WAF → Rate limiting rules), per visitor address

Many Indian phone users share one address (Jio / Airtel carrier NAT), so the limits are generous and aimed at
floods, not people. The website keeps its own finer limits (sign-in per email and per address, the
direct-upload checks, the per-account stream cap).

| Rule | Expression | Rate | Action |
|---|---|---|---|
| Sign-in flood | `starts_with(http.request.uri.path, "/api/auth/") and http.request.method eq "POST"` | 30 requests / 1 min | Block 10 min (429) |
| Event-stream reconnect storm | `http.request.uri.path eq "/api/events"` | 60 requests / 1 min | Block 1 min (429: the tab polls meanwhile) |
| Upload signing | `starts_with(http.request.uri.path, "/api/ingest/") or starts_with(http.request.uri.path, "/api/uploads/")` | 120 requests / 1 min | Block 1 min (429) |
| Whole API | `starts_with(http.request.uri.path, "/api/") and not http.request.uri.path eq "/api/billing/webhook"` | 1200 requests / 1 min | Block 1 min (429) |

Characteristics: IP (on Pro and up: IP with NAT support). Response: status **429**, JSON body
`{"error":"Too many requests. Wait a minute and try again."}`, content type `application/json` (the site
shows the `error` text of a failed call). Free plan: one rule, 10 s period only — then keep only "Sign-in
flood" at 10 requests / 10 s.

## 5. Checks after applying (the T070 tests), on QA first

Run from a laptop (`$SITE` = the QA address, then live):

1. **A public page is cached:** `curl -sI $SITE/pricing | grep -i cf-cache-status` twice: `MISS` then `HIT`.
2. **A signed-in page is never cached (two accounts, same URL):** sign in as account A in one browser and
   account B in another; open the same address (e.g. `/dashboard`, and `/` which must send both to their own
   dashboard). Each sees only their own videos and name. In devtools, every HTML and `/api/` response shows
   `cf-cache-status: DYNAMIC` or `BYPASS`, never `HIT`. Repeat after 5 minutes.
3. **Signed in, the home page still goes to the dashboard:** with A's cookie,
   `curl -sI -H "Cookie: __Secure-authjs.session-token=<A's>" $SITE/` → `307` to `/dashboard`, `BYPASS`.
4. **A rate-limited address gets 429:** `for i in $(seq 40); do curl -s -o /dev/null -w "%{http_code}\n" -X POST $SITE/api/auth/check -H 'Content-Type: application/json' -d '{"email":"x@example.com"}'; done | sort | uniq -c`
   → some `429`. (The website's own per-address limit for this route is 20/min, so 429s appear from both;
   the Cloudflare one shows the `cf-ray` header with no `x-railway` headers.)
5. **The sign-in limits see the visitor, not Cloudflare:** after (4), a second laptop on another network can
   still use the sign-in form at once (with `BEHIND_CLOUDFLARE` unset they would share a lock).
6. **Live updates:** with LIVE_UPDATES on, an export's progress in the editor moves without the 3 s
   status requests (devtools: one `/api/events` request open, a `ping` every 15 s).
7. **Webhook and app:** a Razorpay test payment's webhook arrives (billing page shows it); the phone app
   signs in and lists clips.
8. **Time to first byte from India:** `curl -o /dev/null -s -w "%{time_starttransfer}\n" $SITE/pricing` from an
   Indian network, 10 times, before and after; the target after the Singapore move is p75 ≤ 150 ms.

## 6. If Cloudflare misbehaves (fallback)

- Something cached that shouldn't be: Caching → Configuration → **Purge Everything**, then turn Rule 3 off.
- Cloudflare down or blocking real users: DNS → the website's record → **grey cloud (DNS only)**: traffic goes
  straight to Railway within a minute or two (the record's TTL). Leave `BEHIND_CLOUDFLARE=on` or turn it off,
  either works: without Cloudflare in front the header is never believed (the request isn't from a Cloudflare
  address).
- A rule blocks the webhook or the app: Security → Events, find the rule id, add the path to the skip rule.
