-- Rank-ups (lib/rankLadders): small per-seat facts (staff ticks, counters, Discord-ladder ranks,
-- missed reviews, leave) and the frozen review lists. Both cascade with the clan and the seat.
CREATE TABLE IF NOT EXISTS "rank_marks" (
  "id" serial PRIMARY KEY NOT NULL,
  "clan_id" integer NOT NULL REFERENCES "clans"("id") ON DELETE cascade,
  "seat_id" integer NOT NULL REFERENCES "clan_memberships"("id") ON DELETE cascade,
  "key" text NOT NULL,
  "value" text NOT NULL,
  "updated_by_id" integer REFERENCES "users"("id") ON DELETE set null,
  "updated_at" text DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS') NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "rank_marks_unique" ON "rank_marks" ("clan_id","seat_id","key");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "rank_reviews" (
  "id" serial PRIMARY KEY NOT NULL,
  "clan_id" integer NOT NULL REFERENCES "clans"("id") ON DELETE cascade,
  "ladder_id" text NOT NULL,
  "review_at" text NOT NULL,
  "entries" text DEFAULT '[]' NOT NULL,
  "created_at" text DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS') NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "rank_reviews_unique" ON "rank_reviews" ("clan_id","ladder_id","review_at");
