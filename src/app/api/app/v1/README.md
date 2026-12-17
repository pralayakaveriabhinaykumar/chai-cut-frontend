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
