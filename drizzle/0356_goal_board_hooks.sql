-- A goals board's own Discord webhook (lib/goalBoardHook): goals boards run on a hidden host that never
-- posts to a clan's channels, so the owner or a helper can point the board at a channel of their own.
-- kinds: which posts it wants (done, drop, milestone, call, finished). The posts table claims each post
-- once (event, key) so a rerun or a second box never posts twice.
CREATE TABLE IF NOT EXISTS "goal_board_hooks" (
  "event_id" integer PRIMARY KEY NOT NULL REFERENCES "events"("id") ON DELETE cascade,
  "url" text NOT NULL,
  "kinds" text DEFAULT '[]' NOT NULL,
  "set_by_user_id" integer REFERENCES "users"("id") ON DELETE set null,
  "updated_at" text DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS') NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "goal_board_hook_posts" (
  "event_id" integer NOT NULL REFERENCES "events"("id") ON DELETE cascade,
  "key" text NOT NULL,
  "posted_at" text DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS') NOT NULL,
  PRIMARY KEY ("event_id", "key")
);
