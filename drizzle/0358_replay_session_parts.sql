-- Recording limits (lib/replaySessionRules partVerdict): one plugin recording rolls into a new
-- session after a logout, at its length cap (6 h, 12 h with Long recordings) or when play starts
-- again after an idle pause; idle stretches are never stored. Existing sessions are part 0.
ALTER TABLE "replay_sessions" ADD COLUMN IF NOT EXISTS "part" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "replay_sessions" ADD COLUMN IF NOT EXISTS "active_ms" bigint;--> statement-breakpoint
ALTER TABLE "replay_sessions" ADD COLUMN IF NOT EXISTS "closed" text;--> statement-breakpoint
DROP INDEX IF EXISTS "replay_sessions_user_key_unique";--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "replay_sessions_user_key_unique" ON "replay_sessions" ("user_id", "client_key", "part");
