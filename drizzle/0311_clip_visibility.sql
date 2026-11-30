-- Clips that are gone from Discord, hidden by their owner, or hidden from a clan's feed by its staff.
-- A removed clip keeps status 'posted' (the post happened, so it still counts toward the clip limit
-- and file dedupe) and only drops out of every list. checked_at: when the sweep last asked Discord.
ALTER TABLE "clips" ADD COLUMN IF NOT EXISTS "removed_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "clips" ADD COLUMN IF NOT EXISTS "hidden_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "clips" ADD COLUMN IF NOT EXISTS "clan_hidden_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "clips" ADD COLUMN IF NOT EXISTS "clan_hidden_by" integer REFERENCES "users"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "clips" ADD COLUMN IF NOT EXISTS "checked_at" timestamp with time zone;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "clips_sweep_idx" ON "clips" ("checked_at") WHERE "status" = 'posted' AND "removed_at" IS NULL;
