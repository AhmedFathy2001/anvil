-- A saved template keeps the event's rules, how its teams are made, and its tiles in full, so it comes
-- back as the type it was saved from. Null on templates saved before this.
ALTER TABLE "event_presets" ADD COLUMN IF NOT EXISTS "rules" text;--> statement-breakpoint
ALTER TABLE "event_presets" ADD COLUMN IF NOT EXISTS "team_formation" text;--> statement-breakpoint
ALTER TABLE "event_presets" ADD COLUMN IF NOT EXISTS "team_placement" text;--> statement-breakpoint
ALTER TABLE "event_presets" ADD COLUMN IF NOT EXISTS "team_count" integer;--> statement-breakpoint
ALTER TABLE "event_presets" ADD COLUMN IF NOT EXISTS "team_cap" integer;--> statement-breakpoint
ALTER TABLE "event_presets" ADD COLUMN IF NOT EXISTS "board" text;
