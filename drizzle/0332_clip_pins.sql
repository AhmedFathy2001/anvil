-- A player's pinned clips (up to 3): first on their profile's Clips, newest pin first.
ALTER TABLE "clips" ADD COLUMN IF NOT EXISTS "pinned_at" timestamp with time zone;
