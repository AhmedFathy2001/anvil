-- The live viewer redesign: following a streamer (and the go-live alert), and "keep a public replay".
-- live_follows: who follows whom; alerts off keeps the follow without the alert; last_alert_at is the cooldown.
CREATE TABLE IF NOT EXISTS "live_follows" (
	"follower_id" integer NOT NULL REFERENCES "users"("id") ON DELETE cascade,
	"streamer_id" integer NOT NULL REFERENCES "users"("id") ON DELETE cascade,
	"alerts" boolean DEFAULT true NOT NULL,
	"last_alert_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "live_follows_follower_id_streamer_id_pk" PRIMARY KEY("follower_id","streamer_id")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "live_follows_streamer_idx" ON "live_follows" ("streamer_id");--> statement-breakpoint
-- Everyone's go-live alerts, on unless they turn them off (Settings, Notifications).
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "live_alerts" boolean DEFAULT true NOT NULL;--> statement-breakpoint
-- The recording a stream shared as its replay, and how, so switching it off unshares only that.
ALTER TABLE "replay_streams" ADD COLUMN IF NOT EXISTS "public_replay" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "replay_streams" ADD COLUMN IF NOT EXISTS "replay_session_id" integer REFERENCES "replay_sessions"("id") ON DELETE set null;--> statement-breakpoint
ALTER TABLE "replay_streams" ADD COLUMN IF NOT EXISTS "replay_share" text;
