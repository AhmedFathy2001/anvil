-- Splits: the screenshot behind a plugin drop, and a moderator's check on splits without one
-- (lib/splitDropCheck). Existing rows keep counting as before (staff_check null), except an unchecked
-- plugin source, which always waits.
ALTER TABLE "clan_splits" ADD COLUMN IF NOT EXISTS "proof_url" text;--> statement-breakpoint
ALTER TABLE "clan_splits" ADD COLUMN IF NOT EXISTS "staff_check" text;--> statement-breakpoint
ALTER TABLE "clan_splits" ADD COLUMN IF NOT EXISTS "staff_by" integer REFERENCES "users"("id") ON DELETE set null;--> statement-breakpoint
ALTER TABLE "clan_splits" ADD COLUMN IF NOT EXISTS "staff_at" timestamp with time zone;--> statement-breakpoint
-- Fail closed: a plugin drop from an unchecked source always waits for a moderator.
UPDATE "clan_splits" SET "staff_check" = 'waiting' WHERE "source" = 'plugin_unchecked' AND "staff_check" IS NULL;
