-- Running a live stream (lib/liveMod, lib/liveStaff): the streamer's chat settings (slow mode, who may
-- chat, blocked words), the mods they name on a stream, what they and their mods did (the moderation
-- log), viewers' reports of a stream or a chat line for platform staff, staff's suspensions of live,
-- and on a stream who ended it from the site and whether staff took it out of Live now.
ALTER TABLE "replay_streams" ADD COLUMN IF NOT EXISTS "ended_by" text;--> statement-breakpoint
ALTER TABLE "replay_streams" ADD COLUMN IF NOT EXISTS "hidden_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "replay_streams" ADD COLUMN IF NOT EXISTS "hidden_by" integer REFERENCES "users"("id") ON DELETE set null;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "replay_stream_chat_settings" (
  "streamer_id" integer PRIMARY KEY NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "slow_s" integer DEFAULT 0 NOT NULL,
  "mode" text DEFAULT 'everyone' NOT NULL,
  "words" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "replay_stream_mods" (
  "streamer_id" integer NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "added_by" integer REFERENCES "users"("id") ON DELETE set null,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "replay_stream_mods_streamer_id_user_id_pk" PRIMARY KEY ("streamer_id","user_id")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "replay_stream_mods_user_idx" ON "replay_stream_mods" ("user_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "replay_stream_mod_log" (
  "id" serial PRIMARY KEY NOT NULL,
  "stream_id" integer NOT NULL REFERENCES "replay_streams"("id") ON DELETE cascade,
  "streamer_id" integer NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "actor_id" integer REFERENCES "users"("id") ON DELETE set null,
  "kind" text NOT NULL,
  "target_id" integer REFERENCES "users"("id") ON DELETE set null,
  "detail" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "replay_stream_mod_log_stream_idx" ON "replay_stream_mod_log" ("stream_id","id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "replay_stream_reports" (
  "id" serial PRIMARY KEY NOT NULL,
  "stream_id" integer REFERENCES "replay_streams"("id") ON DELETE set null,
  "streamer_id" integer NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "line_id" integer REFERENCES "replay_stream_chat"("id") ON DELETE set null,
  "line_user_id" integer REFERENCES "users"("id") ON DELETE set null,
  "line_name" text,
  "line_body" text,
  "reporter_id" integer REFERENCES "users"("id") ON DELETE set null,
  "reason" text NOT NULL,
  "note" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "outcome" text,
  "staff_note" text,
  "handled_by" integer REFERENCES "users"("id") ON DELETE set null,
  "handled_at" timestamp with time zone
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "replay_stream_reports_open_idx" ON "replay_stream_reports" ("handled_at","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "replay_stream_reports_stream_idx" ON "replay_stream_reports" ("stream_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "replay_live_suspensions" (
  "user_id" integer PRIMARY KEY NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "until" timestamp with time zone,
  "reason" text NOT NULL,
  "by_user_id" integer REFERENCES "users"("id") ON DELETE set null,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
