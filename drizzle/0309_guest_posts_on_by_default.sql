-- Posting in clans where you are only a guest is ON again unless the player turns it off (reverses
-- 0264's default). `users.block_guest_emissions` = true still means "keep my drops, deaths, pets and
-- levels out of clans where I only hold a guest seat"; only the default changes.

-- 1. New accounts: post in guest clans by default.
ALTER TABLE "users" ALTER COLUMN "block_guest_emissions" SET DEFAULT false;
--> statement-breakpoint
-- 2. EXISTING accounts too (owner's call, 2026-11-29). The column can't tell a player who left 0264's
--    default alone from one who chose quiet, so everyone is switched back on; one clan can still be
--    muted from a character's page, and the switch is in Settings.
UPDATE "users" SET "block_guest_emissions" = false WHERE "block_guest_emissions" = true;
