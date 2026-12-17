-- Point Hunt region unlocks (events.rules.regionUnlocks, lib/regionUnlocks): a tile's region set by hand
-- (NULL = auto from its boss or activity), and the regions each team has opened.
ALTER TABLE "tiles" ADD COLUMN IF NOT EXISTS "region" text;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "event_team_regions" (
	"id" serial PRIMARY KEY NOT NULL,
	"event_id" integer NOT NULL,
	"team_id" integer NOT NULL,
	"region" text NOT NULL,
	"unlocked_at" text NOT NULL,
	"picked_by" integer
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "event_team_regions" ADD CONSTRAINT "event_team_regions_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "event_team_regions" ADD CONSTRAINT "event_team_regions_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "event_team_regions" ADD CONSTRAINT "event_team_regions_picked_by_users_id_fk" FOREIGN KEY ("picked_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "event_team_regions_team_region_unique" ON "event_team_regions" USING btree ("team_id","region");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "event_team_regions_event_idx" ON "event_team_regions" USING btree ("event_id");
