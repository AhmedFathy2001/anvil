-- The end of the move in 0406: nothing running knows the old `clans` table any more, so its name (a view
-- of hosts), the moved columns still on hosts and the triggers that kept both sides in step all go.
-- What they held is in clan_details, friends_hosts and goals_hosts.
--
-- NO DOWNTIME: the previous release already reads and writes only the new tables. A release from before
-- 0406 cannot run on this database.
DROP VIEW "clans";--> statement-breakpoint
DROP TRIGGER "anvil_host_new_to_old" ON "clan_details";--> statement-breakpoint
DROP TRIGGER "anvil_host_new_to_old" ON "friends_hosts";--> statement-breakpoint
DROP TRIGGER "anvil_host_new_to_old" ON "goals_hosts";--> statement-breakpoint
DROP FUNCTION anvil_host_new_to_old();--> statement-breakpoint
DROP TRIGGER "anvil_host_old_to_new" ON "hosts";--> statement-breakpoint
DROP FUNCTION anvil_host_old_to_new();--> statement-breakpoint
-- Stays: a new host of kind 'clan' is a clan from the moment it exists.
CREATE OR REPLACE FUNCTION anvil_host_made() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind = 'clan' THEN
    INSERT INTO clan_details (host_id) VALUES (NEW.id) ON CONFLICT (host_id) DO NOTHING;
  END IF;
  RETURN NULL;
END;
$$;--> statement-breakpoint
ALTER TABLE "hosts"
	DROP COLUMN "in_game_name",
	DROP COLUMN "ingame_name_verified_at",
	DROP COLUMN "ingame_name_claimed_by_account_id",
	DROP COLUMN "recruiting",
	DROP COLUMN "open_to_challenges",
	DROP COLUMN "requirements",
	DROP COLUMN "welcome_types",
	DROP COLUMN "join_questions",
	DROP COLUMN "fund_plan",
	DROP COLUMN "fund_funded",
	DROP COLUMN "fund_short_since",
	DROP COLUMN "fund_closing_at",
	DROP COLUMN "fund_ref",
	DROP COLUMN "friends_owner_user_id",
	DROP COLUMN "goals_account_id",
	DROP COLUMN "goals_default_event_id";
