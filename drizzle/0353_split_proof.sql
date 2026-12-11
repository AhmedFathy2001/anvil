-- Splits: the screenshot behind a plugin drop, and a moderator's check on splits without one
-- (lib/splitDropCheck). Existing rows keep counting as before (staff_check null).
ALTER TABLE "clan_splits" ADD COLUMN IF NOT EXISTS "proof_url" text;--> statement-breakpoint
ALTER TABLE "clan_splits" ADD COLUMN IF NOT EXISTS "staff_check" text;--> statement-breakpoint
ALTER TABLE "clan_splits" ADD COLUMN IF NOT EXISTS "staff_by" integer REFERENCES "users"("id") ON DELETE set null;--> statement-breakpoint
ALTER TABLE "clan_splits" ADD COLUMN IF NOT EXISTS "staff_at" timestamp with time zone;
