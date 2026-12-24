-- Boss Rush loot, checked: a drop waits for staff ('review') or scores ('counted'); why it was held;
-- the raid completion a chest belongs to (its time, ms); its screenshot (asked for big drops); who
-- decided and when.
ALTER TABLE "rush_loot" ADD COLUMN IF NOT EXISTS "status" text DEFAULT 'counted' NOT NULL;--> statement-breakpoint
ALTER TABLE "rush_loot" ADD COLUMN IF NOT EXISTS "flag_reason" text;--> statement-breakpoint
ALTER TABLE "rush_loot" ADD COLUMN IF NOT EXISTS "raid_at" bigint;--> statement-breakpoint
ALTER TABLE "rush_loot" ADD COLUMN IF NOT EXISTS "proof_key" text;--> statement-breakpoint
ALTER TABLE "rush_loot" ADD COLUMN IF NOT EXISTS "screenshot_url" text;--> statement-breakpoint
ALTER TABLE "rush_loot" ADD COLUMN IF NOT EXISTS "clean_screenshot_url" text;--> statement-breakpoint
ALTER TABLE "rush_loot" ADD COLUMN IF NOT EXISTS "decided_by" integer;--> statement-breakpoint
ALTER TABLE "rush_loot" ADD COLUMN IF NOT EXISTS "decided_at" text;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "rush_loot_proof_key_unique" ON "rush_loot" ("proof_key") WHERE proof_key is not null;
