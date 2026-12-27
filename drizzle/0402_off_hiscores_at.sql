-- When a character that had hiscores numbers stopped being found there (banned, renamed, or the name
-- taken by somebody else): lib/offHiscores. Null while it answers. Backfilled from the last good read.
ALTER TABLE "accounts" ADD COLUMN "off_hiscores_at" text;
--> statement-breakpoint
UPDATE "accounts" SET "off_hiscores_at" = coalesce("stats_polled_at", "status_last_checked")
 WHERE "status" = 'unranked' AND "stats_overall_xp" > 0;
