# /api/app/v1: the Shortcut phone app's API

The iPhone and Android app (repo Simba47/shortcut-app) talks to the website's backend **only** through the
routes in this folder. They are a contract with apps already installed on people's phones, which can't be
updated instantly. So:

1. **Never remove or rename a field** in an answer, and never change its type. Add new fields instead.
2. **Every route has its answer's schema** in `src/modules/appApi/contract.ts`. The test `contract.test.ts`
   fails if a route is missing from it, has a method that isn't listed, or answers differently.
3. Routes answer with `ok(schema, body)` and `error(status, message, code)` from `src/modules/appApi/respond.ts`.
4. Routes call the **same services** as the website (`src/server/services/*`). No business rule is written twice.
5. A change that has to break something goes into `/api/app/v2/…`; v1 stays until no supported app version uses it
   (`minAppVersion` in `health`).
6. Changes here need a second person's review.

Plan: `SHORTCUT_APP_PLAN.md` (stage 1 builds sign-in and the first routes).

## Routes (stage 1)

| Route | What |
|---|---|
| `GET config?platform=ios` | What is turned off now (name → words to show), `minAppVersion`, `updateUrl`; no sign-in (server/switches.ts) |
| `GET health` | Is the API there; `minAppVersion` (older apps are asked to update) |
| `POST auth/password` | Email + password → session (the website's checks and lockout) |
| `POST auth/signup` → `POST auth/verify-otp` | Create an account, then the emailed code (with the same `password`, please: auth/verify-otp takes it, optional) → session |
| `POST auth/resend-code` | Send the code again (signup or password_reset) |
| `POST auth/forgot-password` → `POST auth/reset-password` | Reset code by email, then the new password |
| `POST auth/apple` | Sign in with Apple: `identityToken` + the raw `nonce` (iOS gets its SHA-256) → session |
| `POST auth/google` | Google ID token from the phone's Google sign-in → session |
| `POST auth/refresh` | New tokens for the refresh token (it changes every time) |
| `POST auth/signout` | Ends this phone's sign-in |
| `GET me` | Profile, plan and limits, usage, credits, Trial |
| `GET videos`, `GET videos/:id`, `GET videos/:id/clips`, `GET clips/:id` | The account's videos and clips |
| `GET notices` | The facts for account banners |

**Tokens.** Every route except `health`, `config` and `auth/*` sign-ins needs `Authorization: Bearer <accessToken>`.
The access token lasts 1 hour; on `401` with `code: "token_expired"` call `auth/refresh` and retry once.
Any other 401 code (`signed_out`, `account_deleted`, `account_blocked`, `token_invalid`, `refresh_reused`) means:
go to sign-in. Each app sign-in is a device in `user_sessions`, so the plan's device limit counts phones
and browsers together (`modules/auth/devices.ts`).

**Errors** are always `{ error, code? }`; show `error` to the person, act on `code`.

**Setup for Google:** `AUTH_GOOGLE_APP_CLIENT_IDS` = the iOS and Android OAuth client ids (comma-separated,
Google Cloud project of `AUTH_GOOGLE_ID`). Apple: `APPLE_BUNDLE_IDS` (default `app.shortcut.mobile`).

## Routes (stage 3)

| Route | What |
|---|---|
| `POST uploads/price` | Before uploading: `canUpload`, `reason` (plain words), credits it needs and has |
| `POST uploads/start` → `POST uploads/parts` → (PUT each part to its URL, keep the `ETag`) → `POST uploads/finish` | Upload in parts straight to storage; finish makes the video (the website's completeUpload) |
| `POST uploads/abort` | Cancel an upload |
| `POST videos/link` | Import from Google Drive / Dropbox |
| `POST videos/:id/continue` | A link import waiting for its OK (`status: awaiting_ok`) |
| `POST videos/:id/retry`, `DELETE videos/:id` | Retry a failed video; delete a video |
| `POST push/register`, `POST push/unregister` | The phone's Expo push token (per sign-in; signing out removes it) |

**Nothing is sold in the app** (until stage 8): every error message passes through `noSell` (respond.ts), so a
shared website service's "…or upgrade" / "Trial pack" sentence never reaches the phone.

**Notifications:** `startPushSweep` (instrumentation.ts, every 30 s; `PUSH_SWEEP=off` stops it) sends finished
readings, Make my clips runs and exports to phones still signed in, once per job (push_sent), with the website's
own wording (lib/notices.ts finishedNote). Delivery needs the app's push credentials in Expo (APNs key, FCM).
