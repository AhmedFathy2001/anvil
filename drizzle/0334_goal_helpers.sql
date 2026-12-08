-- Goals boards: a finish-by date per goal, and helpers (a streamer's mods) who run the board.
ALTER TABLE "tiles" ADD COLUMN IF NOT EXISTS "goal_due" text;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "goal_board_helpers" (
	"event_id" integer NOT NULL REFERENCES "events"("id") ON DELETE CASCADE,
	"user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
	"created_at" text DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS') NOT NULL,
	PRIMARY KEY ("event_id", "user_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "goal_board_helpers_user_idx" ON "goal_board_helpers" ("user_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "goal_board_helper_links" (
	"event_id" integer PRIMARY KEY NOT NULL REFERENCES "events"("id") ON DELETE CASCADE,
	"token" text NOT NULL UNIQUE,
	"created_at" text DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS') NOT NULL
);
