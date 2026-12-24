-- Boss Rush loot value: one row per drop the plugin priced at a rush target, while the rush ran.
-- gp is the client's own total; items ([id, qty]) come from a plugin that sends them, priced by the
-- site at the market as the rush began. removed_at: staff took the drop out.
CREATE TABLE IF NOT EXISTS "rush_loot" (
	"id" serial PRIMARY KEY NOT NULL,
	"competition_id" integer NOT NULL REFERENCES "weekly_competitions"("id") ON DELETE cascade,
	"participant_id" integer NOT NULL REFERENCES "weekly_participants"("id") ON DELETE cascade,
	"clan_member_id" integer REFERENCES "clan_memberships"("id") ON DELETE set null,
	"source" text NOT NULL,
	"gp" bigint NOT NULL,
	"items" jsonb,
	"occurred_at" text NOT NULL,
	"removed_at" text,
	"created_at" text DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS') NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rush_loot_comp_idx" ON "rush_loot" ("competition_id", "participant_id");
