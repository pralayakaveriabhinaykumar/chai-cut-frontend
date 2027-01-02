import { randomUUID } from 'node:crypto'
import type sql from '@/lib/db'
import { CLIENT_ERRORS_SCHEMA } from './clientErrors'
import { COPY_PIECES_SQL } from './copyPieces'
import { ensureDeviceResultsSchema } from './deviceResultsSchema'
import { makeJobCostsTables } from './jobCostsSchema'
import { ensureJobEventsSchema } from './jobEventsSchema'

// For tests only: the tables of forget.ts, and one row in each about one account. The site's own are made with the site's code, the worker's and
// the admin app's as they are on QA (scripts/ci/schema.sql, 2 Jan 2027)
type Db = typeof sql

export async function makeTables(db: Db): Promise<void> {
  await db.unsafe(CLIENT_ERRORS_SCHEMA); await db.unsafe(COPY_PIECES_SQL)
  await ensureDeviceResultsSchema(); await ensureJobEventsSchema(); await makeJobCostsTables(db as never)
  await db.unsafe(`
    CREATE TABLE IF NOT EXISTS device_shadow (id bigserial PRIMARY KEY, video_id uuid, task text, device jsonb, server jsonb, diff real, passed boolean, at timestamptz DEFAULT now());
    CREATE TABLE IF NOT EXISTS subedit_shadow (id bigserial PRIMARY KEY, clip_id uuid NOT NULL, device_key text NOT NULL, server_key text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE IF NOT EXISTS waitlist (email text PRIMARY KEY, source text NOT NULL DEFAULT 'campaigns', ip text, created_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE IF NOT EXISTS admin_storage_users (user_id uuid PRIMARY KEY, files int NOT NULL, bytes bigint NOT NULL, upload_bytes bigint NOT NULL, copy_bytes bigint NOT NULL, export_bytes bigint NOT NULL, other_bytes bigint NOT NULL, last_file_at timestamptz);
    CREATE TABLE IF NOT EXISTS admin_log (id bigserial PRIMARY KEY, admin_id uuid REFERENCES users(id) ON DELETE SET NULL, admin_email text NOT NULL, action text NOT NULL, target_user_id uuid, target text, reason text, detail jsonb NOT NULL DEFAULT '{}', ip text, created_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE IF NOT EXISTS style_gaps (key text PRIMARY KEY, name text NOT NULL, description text, wanted int NOT NULL DEFAULT 1, sources jsonb NOT NULL DEFAULT '[]', first_at timestamptz NOT NULL DEFAULT now(), last_at timestamptz NOT NULL DEFAULT now(), built boolean NOT NULL DEFAULT false)`)
}

/** `days`: written so long ago */
export async function aboutIt(db: Db, a: { u: string; v: string; c: string; email: string }, days = 0): Promise<{ job: string }> {
  const at = new Date(Date.now() - days * 86_400_000), job = randomUUID()
  await db`INSERT INTO admin_storage_users (user_id, files, bytes, upload_bytes, copy_bytes, export_bytes, other_bytes) VALUES (${a.u}, 1, 1, 1, 0, 0, 0) ON CONFLICT DO NOTHING`
  await db`INSERT INTO client_errors (user_id, place, path, clip_id, message, created_at) VALUES (${a.u}, 'editor', ${`/editor/${a.c}`}, ${a.c}, ${`no name for ${a.email}`}, ${at}), (NULL, 'editor', ${`/editor/${a.c}`}, ${a.c}, 'signed out', ${at})`
  await db`INSERT INTO copy_pieces (video_id, start_ms, end_ms, height, r2_key, status, created_at) VALUES (${a.v}, 0, 60000, 720, ${`raw/${a.u}/v_copy/720_0_60000.mp4`}, 'ready', ${at})`
  await db`INSERT INTO device_results (video_id, task, version, data, created_at) VALUES (${a.v}, 'framing', 1, '{"faces": [1]}', ${at})`
  await db`INSERT INTO device_shadow (video_id, task, device, at) VALUES (${a.v}, 'sound', '{}', ${at})`
  await db`INSERT INTO job_costs (job_id, video_id, user_id, feature, inr, at) VALUES (${job}, ${a.v}, ${a.u}, 'captions', 2.5, ${at})`
  await db`INSERT INTO ai_usage (user_id, video_id, job_id, purpose, model, created_at) VALUES (${a.u}, ${a.v}, ${job}, 'captions', 'a-model', ${at})`
  await db`INSERT INTO job_events (video_id, job_id, step, status, meta, at) VALUES (${a.v}, ${job}, 'render', 'end', NULL, ${at}), (NULL, ${randomUUID()}, 'render', 'end', ${db.json({ clip_id: a.c })}, ${at})`
  await db`INSERT INTO subedit_shadow (clip_id, device_key, server_key, created_at) VALUES (${a.c}, ${`subedit/${a.c}/cast.json`}, ${`subedit/${a.c}/shadow-1.json`}, ${at})`
  // (typed by hand on the page: in any case)
  await db`INSERT INTO waitlist (email, ip) VALUES (${` ${a.email.toUpperCase()}`}, '203.0.113.5')`
  await db`INSERT INTO admin_log (admin_email, action, target_user_id, target, reason, detail) VALUES ('admin@example.test', 'gave_credits', ${a.u}, ${a.email}, 'asked on the phone', ${db.json({ email: a.email })})`
  return { job }
}
