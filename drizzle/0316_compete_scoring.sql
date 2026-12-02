ALTER TABLE "tiles" ADD COLUMN IF NOT EXISTS "scoring" text;
--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN IF NOT EXISTS "run_facts" text;
--> statement-breakpoint
ALTER TABLE "tiles" ADD COLUMN IF NOT EXISTS "places" text;
