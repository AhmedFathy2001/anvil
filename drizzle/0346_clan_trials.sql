-- Trials to join a clan (lib/clanTrials): the clan's checklist, graded by staff after a raid or a
-- recording. The sheet itself lives in settings (trial_sheet); a copy is kept per trial when sent in.
CREATE TABLE IF NOT EXISTS "clan_trials" (
  "id" serial PRIMARY KEY NOT NULL,
  "clan_id" integer NOT NULL REFERENCES "clans"("id") ON DELETE cascade,
  "account_id" integer NOT NULL REFERENCES "accounts"("id") ON DELETE cascade,
  "user_id" integer REFERENCES "users"("id") ON DELETE set null,
  "status" text DEFAULT 'draft' NOT NULL,
  "sheet" jsonb,
  "entries" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "note" text,
  "grades" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "notes" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "graded_by_user_id" integer REFERENCES "users"("id") ON DELETE set null,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "submitted_at" timestamp with time zone,
  "decided_at" timestamp with time zone,
  "decided_by_user_id" integer REFERENCES "users"("id") ON DELETE set null,
  "decided_note" text
);
CREATE UNIQUE INDEX IF NOT EXISTS "clan_trials_live_unique" ON "clan_trials" ("clan_id", "account_id") WHERE status in ('draft', 'submitted');
CREATE INDEX IF NOT EXISTS "clan_trials_clan_status_idx" ON "clan_trials" ("clan_id", "status");
