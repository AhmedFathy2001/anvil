-- Only a real clan's in-game name is one of a kind, and clan_details holds that rule (0406). The same
-- rule was still on the old column of hosts, where a goals board that an old bug had given a clan's
-- name to would block the real clan from claiming it.
--
-- The previous release is still held to it: what it writes to hosts goes on to clan_details by trigger.
DROP INDEX IF EXISTS "clans_verified_ingame_name_unique";--> statement-breakpoint
DROP INDEX IF EXISTS "clans_ingame_name_unique";
