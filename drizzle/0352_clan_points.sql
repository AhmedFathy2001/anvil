-- Clan points and splits (lib/clanPoints): an award ledger, drops split with the people who were
-- there, and each person's share (counted once they confirm it). All cascade with the clan and seat.
CREATE TABLE IF NOT EXISTS "clan_points" (
  "id" serial PRIMARY KEY NOT NULL,
  "clan_id" integer NOT NULL REFERENCES "clans"("id") ON DELETE cascade,
  "seat_id" integer NOT NULL REFERENCES "clan_memberships"("id") ON DELETE cascade,
  "source" text NOT NULL,
  "ref" text NOT NULL,
  "points" integer NOT NULL,
  "giver_seat_id" integer REFERENCES "clan_memberships"("id") ON DELETE set null,
  "giver_user_id" integer REFERENCES "users"("id") ON DELETE set null,
  "reason" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "clan_points_once" ON "clan_points" ("clan_id","seat_id","source","ref");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "clan_points_clan_created_idx" ON "clan_points" ("clan_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "clan_points_seat_idx" ON "clan_points" ("seat_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "clan_splits" (
  "id" serial PRIMARY KEY NOT NULL,
  "clan_id" integer NOT NULL REFERENCES "clans"("id") ON DELETE cascade,
  "seat_id" integer NOT NULL REFERENCES "clan_memberships"("id") ON DELETE cascade,
  "item" text NOT NULL,
  "item_id" integer,
  "value" bigint NOT NULL,
  "source" text NOT NULL,
  "status" text DEFAULT 'open' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "split_at" timestamp with time zone
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "clan_splits_clan_status_idx" ON "clan_splits" ("clan_id","status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "clan_splits_seat_idx" ON "clan_splits" ("seat_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "clan_split_shares" (
  "id" serial PRIMARY KEY NOT NULL,
  "split_id" integer NOT NULL REFERENCES "clan_splits"("id") ON DELETE cascade,
  "seat_id" integer NOT NULL REFERENCES "clan_memberships"("id") ON DELETE cascade,
  "share" bigint NOT NULL,
  "confirmed_at" timestamp with time zone
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "clan_split_shares_unique" ON "clan_split_shares" ("split_id","seat_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "clan_split_shares_seat_idx" ON "clan_split_shares" ("seat_id");
