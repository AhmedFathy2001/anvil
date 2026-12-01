ALTER TABLE "tiles" ADD COLUMN IF NOT EXISTS "compete" text;
--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN IF NOT EXISTS "gear_value" bigint;
--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN IF NOT EXISTS "encounter" text;
