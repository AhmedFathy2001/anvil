-- Clan polls (lib/clanPolls): votes on the next competition, on the site and in a native Discord
-- poll, and the winner's pick that chooses the options. Votes cascade with their poll.
CREATE TABLE IF NOT EXISTS "clan_polls" (
  "id" serial PRIMARY KEY NOT NULL,
  "clan_id" integer NOT NULL REFERENCES "clans"("id") ON DELETE cascade,
  "kind" text DEFAULT 'staff' NOT NULL,
  "status" text DEFAULT 'open' NOT NULL,
  "question" text NOT NULL,
  "options" text DEFAULT '[]' NOT NULL,
  "multi" boolean DEFAULT false NOT NULL,
  "closes_at" text,
  "channel_id" text,
  "message_id" text,
  "result_mode" text DEFAULT 'winner' NOT NULL,
  "top_n" integer DEFAULT 1 NOT NULL,
  "make" text DEFAULT 'auto' NOT NULL,
  "start_at" text,
  "start_delay_hours" integer DEFAULT 0 NOT NULL,
  "length_days" integer DEFAULT 7 NOT NULL,
  "template_competition_id" integer REFERENCES "weekly_competitions"("id") ON DELETE set null,
  "roster_only" boolean DEFAULT true NOT NULL,
  "copy_money" boolean DEFAULT false NOT NULL,
  "source_competition_id" integer REFERENCES "weekly_competitions"("id") ON DELETE set null,
  "pickers" text,
  "pick_by" text,
  "max_picks" integer DEFAULT 3 NOT NULL,
  "poll_hours" integer DEFAULT 48 NOT NULL,
  "result" text,
  "created_by_id" integer REFERENCES "users"("id") ON DELETE set null,
  "created_at" text DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS') NOT NULL,
  "decided_at" text
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "clan_polls_clan_status_idx" ON "clan_polls" ("clan_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "clan_polls_source_unique" ON "clan_polls" ("source_competition_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "clan_poll_votes" (
  "id" serial PRIMARY KEY NOT NULL,
  "poll_id" integer NOT NULL REFERENCES "clan_polls"("id") ON DELETE cascade,
  "voter_key" text NOT NULL,
  "option_id" text NOT NULL,
  "source" text NOT NULL,
  "created_at" text DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS') NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "clan_poll_votes_unique" ON "clan_poll_votes" ("poll_id","voter_key","option_id","source");
