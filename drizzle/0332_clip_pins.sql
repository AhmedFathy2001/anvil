-- A player's own say over their clips on their profile: pins (up to 3, first on the profile's Clips,
-- newest pin first) and a title of their own in place of the caption's headline.
ALTER TABLE "clips" ADD COLUMN IF NOT EXISTS "pinned_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "clips" ADD COLUMN IF NOT EXISTS "title" text;
