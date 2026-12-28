-- Boards belong to a HOST, not a clan. A clans row was two things in one: what any host needs (address,
-- name, look, plan) and what only a real in-game clan has (its name in the game, recruiting, the fund).
-- So creator spaces, goals boards and friends events all had to pass for clans.
--
--   hosts          the old clans table under its right name: same rows, same ids, same foreign keys
--   clan_details   one row per REAL clan, with what only a clan has (lib code calls it `clans`)
--   goals_hosts    whose character a goals host is for
--   friends_hosts  whose friends host it is
--
-- NO DOWNTIME: the previous release keeps serving while this runs, and only knows `clans`. That name
-- stays as a view of hosts, and hosts keeps the moved columns, in step both ways by trigger. A later
-- release drops the view, those columns and the anvil_host_* triggers.
ALTER TABLE "clans" RENAME TO "hosts";--> statement-breakpoint
CREATE TABLE "clan_details" (
	"host_id" integer PRIMARY KEY NOT NULL REFERENCES "public"."hosts"("id") ON DELETE cascade,
	"in_game_name" text,
	"ingame_name_verified_at" text,
	"ingame_name_claimed_by_account_id" integer REFERENCES "public"."accounts"("id") ON DELETE set null,
	"recruiting" boolean DEFAULT false NOT NULL,
	"open_to_challenges" boolean DEFAULT false NOT NULL,
	"requirements" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"welcome_types" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"join_questions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"fund_plan" text,
	"fund_funded" boolean DEFAULT false NOT NULL,
	"fund_short_since" text,
	"fund_closing_at" text,
	"fund_ref" text
);
--> statement-breakpoint
INSERT INTO "clan_details" ("host_id", in_game_name, ingame_name_verified_at, ingame_name_claimed_by_account_id, recruiting, open_to_challenges, requirements, welcome_types, join_questions, fund_plan, fund_funded, fund_short_since, fund_closing_at, fund_ref) SELECT "id", in_game_name, ingame_name_verified_at, ingame_name_claimed_by_account_id, recruiting, open_to_challenges, requirements, welcome_types, join_questions, fund_plan, fund_funded, fund_short_since, fund_closing_at, fund_ref FROM "hosts" WHERE "kind" = 'clan';--> statement-breakpoint
CREATE UNIQUE INDEX "clan_details_verified_ingame_name_unique" ON "clan_details" USING btree (lower(in_game_name)) WHERE ingame_name_verified_at is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "clan_details_ingame_name_unique" ON "clan_details" USING btree (lower(trim(in_game_name))) WHERE in_game_name is not null and trim(in_game_name) <> '';--> statement-breakpoint
CREATE UNIQUE INDEX "clan_details_fund_ref_unique" ON "clan_details" USING btree ("fund_ref");--> statement-breakpoint
CREATE TABLE "friends_hosts" (
	"host_id" integer PRIMARY KEY NOT NULL REFERENCES "public"."hosts"("id") ON DELETE cascade,
	"owner_user_id" integer REFERENCES "public"."users"("id") ON DELETE set null
);
--> statement-breakpoint
INSERT INTO "friends_hosts" SELECT "id", "friends_owner_user_id" FROM "hosts" WHERE "kind" = 'friends';--> statement-breakpoint
CREATE UNIQUE INDEX "friends_hosts_owner_unique" ON "friends_hosts" USING btree ("owner_user_id");--> statement-breakpoint
CREATE TABLE "goals_hosts" (
	"host_id" integer PRIMARY KEY NOT NULL REFERENCES "public"."hosts"("id") ON DELETE cascade,
	"account_id" integer NOT NULL REFERENCES "public"."accounts"("id") ON DELETE cascade,
	"default_event_id" integer
);
--> statement-breakpoint
INSERT INTO "goals_hosts" SELECT "id", "goals_account_id", "goals_default_event_id" FROM "hosts" WHERE "kind" = 'goals' AND "goals_account_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "goals_hosts_account_unique" ON "goals_hosts" USING btree ("account_id");--> statement-breakpoint
-- What only a real clan has points at the clan, so no other host can ever have it.
ALTER TABLE "weekly_competitions" DROP CONSTRAINT "weekly_competitions_clan_id_clans_id_fk", ADD CONSTRAINT "weekly_competitions_clan_id_clan_details_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clan_details"("host_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clan_bans" DROP CONSTRAINT "clan_bans_clan_id_fkey", ADD CONSTRAINT "clan_bans_clan_id_clan_details_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clan_details"("host_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guides" DROP CONSTRAINT "guides_clan_id_fkey", ADD CONSTRAINT "guides_clan_id_clan_details_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clan_details"("host_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guide_posts" DROP CONSTRAINT "guide_posts_clan_id_fkey", ADD CONSTRAINT "guide_posts_clan_id_clan_details_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clan_details"("host_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guide_categories" DROP CONSTRAINT "guide_categories_clan_id_fkey", ADD CONSTRAINT "guide_categories_clan_id_clan_details_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clan_details"("host_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guide_bulk_runs" DROP CONSTRAINT "guide_bulk_runs_clan_id_fkey", ADD CONSTRAINT "guide_bulk_runs_clan_id_clan_details_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clan_details"("host_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clan_coffer_sync_state" DROP CONSTRAINT "clan_coffer_sync_state_clan_id_clans_id_fk", ADD CONSTRAINT "clan_coffer_sync_state_clan_id_clan_details_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clan_details"("host_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clan_coffer_sync_events" DROP CONSTRAINT "clan_coffer_sync_events_clan_id_clans_id_fk", ADD CONSTRAINT "clan_coffer_sync_events_clan_id_clan_details_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clan_details"("host_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "library_boards" DROP CONSTRAINT "library_boards_clan_id_fkey", ADD CONSTRAINT "library_boards_clan_id_clan_details_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clan_details"("host_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "library_proposals" DROP CONSTRAINT "library_proposals_clan_id_fkey", ADD CONSTRAINT "library_proposals_clan_id_clan_details_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clan_details"("host_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clan_events" DROP CONSTRAINT "clan_events_clan_id_fkey", ADD CONSTRAINT "clan_events_clan_id_clan_details_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clan_details"("host_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clan_event_questions" DROP CONSTRAINT "clan_event_questions_clan_id_fkey", ADD CONSTRAINT "clan_event_questions_clan_id_clan_details_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clan_details"("host_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clan_event_signups" DROP CONSTRAINT "clan_event_signups_clan_id_fkey", ADD CONSTRAINT "clan_event_signups_clan_id_clan_details_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clan_details"("host_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clan_event_payouts" DROP CONSTRAINT "clan_event_payouts_clan_id_fkey", ADD CONSTRAINT "clan_event_payouts_clan_id_clan_details_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clan_details"("host_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clan_event_survey_responses" DROP CONSTRAINT "clan_event_survey_responses_clan_id_fkey", ADD CONSTRAINT "clan_event_survey_responses_clan_id_clan_details_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clan_details"("host_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clan_coffer_broadcasts" DROP CONSTRAINT "clan_coffer_broadcasts_clan_id_fkey", ADD CONSTRAINT "clan_coffer_broadcasts_clan_id_clan_details_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clan_details"("host_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clan_boosts" DROP CONSTRAINT "clan_boosts_clan_id_fkey", ADD CONSTRAINT "clan_boosts_clan_id_clan_details_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clan_details"("host_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clan_boost_state" DROP CONSTRAINT "clan_boost_state_clan_id_fkey", ADD CONSTRAINT "clan_boost_state_clan_id_clan_details_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clan_details"("host_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "weekly_competition_clans" DROP CONSTRAINT "weekly_competition_clans_clan_id_clans_id_fk", ADD CONSTRAINT "weekly_competition_clans_clan_id_clan_details_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clan_details"("host_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "weekly_participants" DROP CONSTRAINT "weekly_participants_clan_id_clans_id_fk", ADD CONSTRAINT "weekly_participants_clan_id_clan_details_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clan_details"("host_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clan_blocks" DROP CONSTRAINT "clan_blocks_clan_id_clans_id_fk", ADD CONSTRAINT "clan_blocks_clan_id_clan_details_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clan_details"("host_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clan_blocks" DROP CONSTRAINT "clan_blocks_blocked_clan_id_clans_id_fk", ADD CONSTRAINT "clan_blocks_blocked_clan_id_clan_details_fk" FOREIGN KEY ("blocked_clan_id") REFERENCES "public"."clan_details"("host_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "banned_discord_ids" DROP CONSTRAINT "banned_discord_ids_clan_id_clans_id_fk", ADD CONSTRAINT "banned_discord_ids_clan_id_clan_details_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clan_details"("host_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clan_extra_memberships" DROP CONSTRAINT "clan_extra_memberships_clan_id_clans_id_fk", ADD CONSTRAINT "clan_extra_memberships_clan_id_clan_details_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clan_details"("host_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clan_fund_pledges" DROP CONSTRAINT "clan_fund_pledges_clan_id_fkey", ADD CONSTRAINT "clan_fund_pledges_clan_id_clan_details_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clan_details"("host_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guide_contributions" DROP CONSTRAINT "guide_contributions_clan_id_fkey", ADD CONSTRAINT "guide_contributions_clan_id_clan_details_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clan_details"("host_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guide_tips" DROP CONSTRAINT "guide_tips_clan_id_fkey", ADD CONSTRAINT "guide_tips_clan_id_clan_details_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clan_details"("host_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guide_piece_overrides" DROP CONSTRAINT "guide_piece_overrides_clan_id_fkey", ADD CONSTRAINT "guide_piece_overrides_clan_id_clan_details_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clan_details"("host_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guide_piece_revisions" DROP CONSTRAINT "guide_piece_revisions_clan_id_fkey", ADD CONSTRAINT "guide_piece_revisions_clan_id_clan_details_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clan_details"("host_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clan_trials" DROP CONSTRAINT "clan_trials_clan_id_fkey", ADD CONSTRAINT "clan_trials_clan_id_clan_details_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clan_details"("host_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clan_polls" DROP CONSTRAINT "clan_polls_clan_id_fkey", ADD CONSTRAINT "clan_polls_clan_id_clan_details_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clan_details"("host_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rank_marks" DROP CONSTRAINT "rank_marks_clan_id_fkey", ADD CONSTRAINT "rank_marks_clan_id_clan_details_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clan_details"("host_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rank_reviews" DROP CONSTRAINT "rank_reviews_clan_id_fkey", ADD CONSTRAINT "rank_reviews_clan_id_clan_details_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clan_details"("host_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clan_points" DROP CONSTRAINT "clan_points_clan_id_fkey", ADD CONSTRAINT "clan_points_clan_id_clan_details_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clan_details"("host_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clan_splits" DROP CONSTRAINT "clan_splits_clan_id_fkey", ADD CONSTRAINT "clan_splits_clan_id_clan_details_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clan_details"("host_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clan_recruit_requests" DROP CONSTRAINT "clan_recruit_requests_clan_id_clans_id_fk", ADD CONSTRAINT "clan_recruit_requests_clan_id_clan_details_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clan_details"("host_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- A new host of kind 'clan' is a clan, whichever code makes it. The owner columns are only ever filled by
-- the previous release; this one writes goals_hosts and friends_hosts itself.
CREATE FUNCTION anvil_host_made() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind = 'clan' THEN
    INSERT INTO clan_details (host_id, in_game_name, ingame_name_verified_at, ingame_name_claimed_by_account_id, recruiting, open_to_challenges, requirements, welcome_types, join_questions, fund_plan, fund_funded, fund_short_since, fund_closing_at, fund_ref)
      VALUES (NEW.id, NEW.in_game_name, NEW.ingame_name_verified_at, NEW.ingame_name_claimed_by_account_id, NEW.recruiting, NEW.open_to_challenges, NEW.requirements, NEW.welcome_types, NEW.join_questions, NEW.fund_plan, NEW.fund_funded, NEW.fund_short_since, NEW.fund_closing_at, NEW.fund_ref) ON CONFLICT (host_id) DO NOTHING;
  ELSIF NEW.kind = 'friends' AND NEW.friends_owner_user_id IS NOT NULL THEN
    INSERT INTO friends_hosts (host_id, owner_user_id) VALUES (NEW.id, NEW.friends_owner_user_id) ON CONFLICT (host_id) DO NOTHING;
  ELSIF NEW.kind = 'goals' AND NEW.goals_account_id IS NOT NULL THEN
    INSERT INTO goals_hosts (host_id, account_id, default_event_id) VALUES (NEW.id, NEW.goals_account_id, NEW.goals_default_event_id) ON CONFLICT (host_id) DO NOTHING;
  END IF;
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER anvil_host_made AFTER INSERT ON "hosts" FOR EACH ROW EXECUTE FUNCTION anvil_host_made();--> statement-breakpoint
-- Previous release -> new tables.
CREATE FUNCTION anvil_host_old_to_new() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE clan_details d SET (in_game_name, ingame_name_verified_at, ingame_name_claimed_by_account_id, recruiting, open_to_challenges, requirements, welcome_types, join_questions, fund_plan, fund_funded, fund_short_since, fund_closing_at, fund_ref) = ROW(NEW.in_game_name, NEW.ingame_name_verified_at, NEW.ingame_name_claimed_by_account_id, NEW.recruiting, NEW.open_to_challenges, NEW.requirements, NEW.welcome_types, NEW.join_questions, NEW.fund_plan, NEW.fund_funded, NEW.fund_short_since, NEW.fund_closing_at, NEW.fund_ref)
    WHERE d.host_id = NEW.id AND (d.in_game_name, d.ingame_name_verified_at, d.ingame_name_claimed_by_account_id, d.recruiting, d.open_to_challenges, d.requirements, d.welcome_types, d.join_questions, d.fund_plan, d.fund_funded, d.fund_short_since, d.fund_closing_at, d.fund_ref) IS DISTINCT FROM (NEW.in_game_name, NEW.ingame_name_verified_at, NEW.ingame_name_claimed_by_account_id, NEW.recruiting, NEW.open_to_challenges, NEW.requirements, NEW.welcome_types, NEW.join_questions, NEW.fund_plan, NEW.fund_funded, NEW.fund_short_since, NEW.fund_closing_at, NEW.fund_ref);
  UPDATE friends_hosts f SET owner_user_id = NEW.friends_owner_user_id
    WHERE f.host_id = NEW.id AND f.owner_user_id IS DISTINCT FROM NEW.friends_owner_user_id;
  UPDATE goals_hosts g SET default_event_id = NEW.goals_default_event_id
    WHERE g.host_id = NEW.id AND g.default_event_id IS DISTINCT FROM NEW.goals_default_event_id;
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER anvil_host_old_to_new AFTER UPDATE OF in_game_name, ingame_name_verified_at, ingame_name_claimed_by_account_id, recruiting, open_to_challenges, requirements, welcome_types, join_questions, fund_plan, fund_funded, fund_short_since, fund_closing_at, fund_ref, friends_owner_user_id, goals_default_event_id ON "hosts" FOR EACH ROW EXECUTE FUNCTION anvil_host_old_to_new();--> statement-breakpoint
-- New tables -> previous release.
CREATE FUNCTION anvil_host_new_to_old() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'clan_details' THEN
    UPDATE hosts h SET (in_game_name, ingame_name_verified_at, ingame_name_claimed_by_account_id, recruiting, open_to_challenges, requirements, welcome_types, join_questions, fund_plan, fund_funded, fund_short_since, fund_closing_at, fund_ref) = ROW(NEW.in_game_name, NEW.ingame_name_verified_at, NEW.ingame_name_claimed_by_account_id, NEW.recruiting, NEW.open_to_challenges, NEW.requirements, NEW.welcome_types, NEW.join_questions, NEW.fund_plan, NEW.fund_funded, NEW.fund_short_since, NEW.fund_closing_at, NEW.fund_ref)
      WHERE h.id = NEW.host_id AND (h.in_game_name, h.ingame_name_verified_at, h.ingame_name_claimed_by_account_id, h.recruiting, h.open_to_challenges, h.requirements, h.welcome_types, h.join_questions, h.fund_plan, h.fund_funded, h.fund_short_since, h.fund_closing_at, h.fund_ref) IS DISTINCT FROM (NEW.in_game_name, NEW.ingame_name_verified_at, NEW.ingame_name_claimed_by_account_id, NEW.recruiting, NEW.open_to_challenges, NEW.requirements, NEW.welcome_types, NEW.join_questions, NEW.fund_plan, NEW.fund_funded, NEW.fund_short_since, NEW.fund_closing_at, NEW.fund_ref);
  ELSIF TG_TABLE_NAME = 'friends_hosts' THEN
    UPDATE hosts h SET friends_owner_user_id = NEW.owner_user_id
      WHERE h.id = NEW.host_id AND h.friends_owner_user_id IS DISTINCT FROM NEW.owner_user_id;
  ELSE
    UPDATE hosts h SET goals_account_id = NEW.account_id, goals_default_event_id = NEW.default_event_id
      WHERE h.id = NEW.host_id AND (h.goals_account_id, h.goals_default_event_id) IS DISTINCT FROM (NEW.account_id, NEW.default_event_id);
  END IF;
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER anvil_host_new_to_old AFTER INSERT OR UPDATE ON "clan_details" FOR EACH ROW EXECUTE FUNCTION anvil_host_new_to_old();--> statement-breakpoint
CREATE TRIGGER anvil_host_new_to_old AFTER INSERT OR UPDATE ON "friends_hosts" FOR EACH ROW EXECUTE FUNCTION anvil_host_new_to_old();--> statement-breakpoint
CREATE TRIGGER anvil_host_new_to_old AFTER INSERT OR UPDATE ON "goals_hosts" FOR EACH ROW EXECUTE FUNCTION anvil_host_new_to_old();--> statement-breakpoint
-- A deleted character takes its goals boards along, host and all.
CREATE FUNCTION anvil_goals_host_gone() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM hosts WHERE id = OLD.host_id;
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER goals_hosts_gone AFTER DELETE ON "goals_hosts" FOR EACH ROW EXECUTE FUNCTION anvil_goals_host_gone();--> statement-breakpoint
-- Same rules as 0328, off the character table.
CREATE OR REPLACE FUNCTION anvil_sync_goals_staff(acct integer) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  host integer;
  owner_user integer;
BEGIN
  SELECT host_id INTO host FROM goals_hosts WHERE account_id = acct;
  IF host IS NULL THEN RETURN; END IF;
  SELECT u.id INTO owner_user
    FROM accounts a JOIN users u ON u.player_id = a.player_id
    WHERE a.id = acct AND a.claimed_at IS NOT NULL
    ORDER BY u.id LIMIT 1;
  IF owner_user IS NULL THEN
    -- Unclaimed: whoever prepared it keeps it only until somebody claims the character.
    IF EXISTS (SELECT 1 FROM clan_staff WHERE clan_id = host AND role = 'owner') THEN
      DELETE FROM clan_staff WHERE clan_id = host;
    END IF;
    RETURN;
  END IF;
  DELETE FROM clan_staff WHERE clan_id = host AND user_id <> owner_user;
  INSERT INTO clan_staff (clan_id, user_id, role, can_edit_tiles)
    VALUES (host, owner_user, 'owner', true)
    ON CONFLICT (clan_id, user_id) DO UPDATE SET role = 'owner', can_edit_tiles = true;
END;
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION anvil_goals_staff_on_user() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  acct integer;
BEGIN
  FOR acct IN
    SELECT g.account_id FROM goals_hosts g JOIN accounts a ON a.id = g.account_id
    WHERE a.player_id IN (OLD.player_id, NEW.player_id)
  LOOP
    PERFORM anvil_sync_goals_staff(acct);
  END LOOP;
  RETURN NULL;
END;
$$;--> statement-breakpoint
-- The previous release's name for hosts.
CREATE VIEW "clans" AS SELECT "id", "slug", "custom_domain", "name", "in_game_name", "status", "plan", "member_cap", "created_at", "contact_email", "gumroad_sale_id", "gumroad_subscription_id", "gumroad_product_id", "gumroad_product_permalink", "gumroad_ref", "trial_ends_at", "current_period_end", "cancel_at_period_end", "guest_policy", "ingame_name_verified_at", "ingame_name_claimed_by_account_id", "visibility", "tagline", "description", "focus", "recruiting", "open_to_challenges", "requirements", "logo_url", "banner_url", "banner_position", "platform_hidden", "kind", "streaming", "highlights_auto_clip", "highlights_promo", "accent_color", "art_palette", "friends_owner_user_id", "found_via", "found_via_note", "paid_since", "paid_ended_at", "plan_paid_by_user_id", "fund_plan", "fund_funded", "fund_short_since", "fund_ref", "fund_closing_at", "goals_account_id", "goals_default_event_id", "welcome_types", "join_questions" FROM "hosts";
