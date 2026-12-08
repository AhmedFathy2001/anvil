-- Goals boards, the viewers' side (lib/goalViewers): hype a goal, call the next one, follow a board,
-- cheer a finished goal. Timestamps match completions.completed_at ('YYYY-MM-DD HH24:MI:SS', UTC).
CREATE TABLE IF NOT EXISTS "goal_hypes" (
  "id" serial PRIMARY KEY NOT NULL,
  "event_id" integer NOT NULL REFERENCES "events"("id") ON DELETE cascade,
  "tile_id" integer NOT NULL REFERENCES "tiles"("id") ON DELETE cascade,
  "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "created_at" text DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS') NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "goal_hypes_viewer_unique" ON "goal_hypes" USING btree ("event_id","user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "goal_hypes_tile_idx" ON "goal_hypes" USING btree ("tile_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "goal_calls" (
  "id" serial PRIMARY KEY NOT NULL,
  "event_id" integer NOT NULL REFERENCES "events"("id") ON DELETE cascade,
  "tile_id" integer NOT NULL REFERENCES "tiles"("id") ON DELETE cascade,
  "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "created_at" text DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS') NOT NULL,
  "settled_tile_id" integer,
  "settled_at" text,
  "correct" boolean
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "goal_calls_open_unique" ON "goal_calls" USING btree ("event_id","user_id") WHERE settled_at is null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "goal_calls_event_idx" ON "goal_calls" USING btree ("event_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "goal_follows" (
  "event_id" integer NOT NULL REFERENCES "events"("id") ON DELETE cascade,
  "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "created_at" text DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS') NOT NULL,
  CONSTRAINT "goal_follows_event_id_user_id_pk" PRIMARY KEY("event_id","user_id")
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "goal_cheers" (
  "id" serial PRIMARY KEY NOT NULL,
  "event_id" integer NOT NULL REFERENCES "events"("id") ON DELETE cascade,
  "tile_id" integer NOT NULL REFERENCES "tiles"("id") ON DELETE cascade,
  "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "body" text NOT NULL,
  "created_at" text DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS') NOT NULL,
  "hidden_at" text
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "goal_cheers_viewer_unique" ON "goal_cheers" USING btree ("tile_id","user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "goal_cheers_event_idx" ON "goal_cheers" USING btree ("event_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "goal_finish_seen" (
  "tile_id" integer PRIMARY KEY NOT NULL REFERENCES "tiles"("id") ON DELETE cascade,
  "event_id" integer NOT NULL REFERENCES "events"("id") ON DELETE cascade,
  "completed_at" text NOT NULL,
  "seen_at" text DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS') NOT NULL
);--> statement-breakpoint
-- Goals already finished before this release are not news: mark them seen so the first tick sends no
-- stale DMs and settles nothing against them.
INSERT INTO "goal_finish_seen" ("tile_id", "event_id", "completed_at")
SELECT c.tile_id, t.event_id, min(c.completed_at)
FROM "completions" c
JOIN "tiles" t ON t.id = c.tile_id
JOIN "events" e ON e.id = t.event_id
JOIN "clans" k ON k.id = e.clan_id AND k.kind = 'goals'
GROUP BY c.tile_id, t.event_id
ON CONFLICT DO NOTHING;
