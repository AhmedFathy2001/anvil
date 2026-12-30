-- A competition's start and results posts can each be left out of Discord. On for every existing one.
ALTER TABLE "weekly_competitions" ADD COLUMN IF NOT EXISTS "post_on_start" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "weekly_competitions" ADD COLUMN IF NOT EXISTS "post_on_end" boolean DEFAULT true NOT NULL;
