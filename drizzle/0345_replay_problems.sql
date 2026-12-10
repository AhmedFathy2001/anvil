-- Replay rendering problems (lib/replayProblems): what the 3D viewer noticed itself, folded to one row
-- per class + key + map square with a count, and viewers' own "Something looks wrong" reports with a
-- small screenshot in the private bucket. Both pruned after 30 days by the media-retention cron.
CREATE TABLE IF NOT EXISTS "replay_problems" (
	"id" serial PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"key" text NOT NULL,
	"area" integer DEFAULT -1 NOT NULL,
	"count" integer DEFAULT 1 NOT NULL,
	"sample" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "replay_problems_kind_key_area_unique" ON "replay_problems" ("kind", "key", "area");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "replay_problems_last_seen_idx" ON "replay_problems" ("last_seen_at");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "replay_problem_reports" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
	"reason" text NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"replay_id" integer,
	"session_id" integer,
	"position_ms" integer,
	"area" integer DEFAULT -1 NOT NULL,
	"camera" jsonb,
	"context" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"shot_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "replay_problem_reports_created_idx" ON "replay_problem_reports" ("created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "replay_problem_reports_reason_area_idx" ON "replay_problem_reports" ("reason", "area");
