-- Hosts: whoever runs a board. A clan is one kind of host, not the thing every board hangs off, so a
-- goals board, a friends event or a creator space no longer has to pretend to be a clan (step 1 of 4).
--
-- A host shares its id with its clans row and both draw from one sequence, so nothing is renumbered.
-- Every clans row still exists and still says what it is; this only moves the foreign keys of what any
-- host can have (events, staff, settings, seats, ...) off clans. What only a real clan has (roster
-- competitions, ranks, points, polls, guides, bans) keeps pointing at clans.
CREATE TABLE "hosts" (
	"id" integer PRIMARY KEY DEFAULT nextval('clans_id_seq') NOT NULL,
	"kind" text NOT NULL,
	"created_at" text DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS') NOT NULL,
	CONSTRAINT "hosts_kind_check" CHECK ("kind" in ('clan', 'creator', 'friends', 'goals'))
);
--> statement-breakpoint
-- Nothing may add a clan between the copy and the trigger.
LOCK TABLE "clans" IN SHARE ROW EXCLUSIVE MODE;--> statement-breakpoint
INSERT INTO "hosts" ("id", "kind", "created_at") SELECT "id", "kind", "created_at" FROM "clans";--> statement-breakpoint
CREATE INDEX "hosts_kind_idx" ON "hosts" USING btree ("kind");--> statement-breakpoint
-- A new clans row makes its host, whichever code inserts it. AFTER insert, not BEFORE: an insert that
-- hits ON CONFLICT DO NOTHING must not leave a host behind.
CREATE FUNCTION anvil_clan_host() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO hosts (id, kind, created_at) VALUES (NEW.id, NEW.kind, NEW.created_at) ON CONFLICT (id) DO NOTHING;
  ELSIF TG_OP = 'UPDATE' THEN
    UPDATE hosts SET kind = NEW.kind WHERE id = NEW.id;
  ELSE
    DELETE FROM hosts WHERE id = OLD.id;
  END IF;
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER clans_host_ins_del AFTER INSERT OR DELETE ON "clans" FOR EACH ROW EXECUTE FUNCTION anvil_clan_host();--> statement-breakpoint
CREATE TRIGGER clans_host_upd AFTER UPDATE OF "kind" ON "clans" FOR EACH ROW WHEN (OLD.kind IS DISTINCT FROM NEW.kind) EXECUTE FUNCTION anvil_clan_host();--> statement-breakpoint
-- Deferred: the host is made by the trigger, after the row this checks.
ALTER TABLE "clans" ADD CONSTRAINT "clans_id_hosts_id_fk" FOREIGN KEY ("id") REFERENCES "public"."hosts"("id") ON DELETE cascade ON UPDATE no action DEFERRABLE INITIALLY DEFERRED;--> statement-breakpoint
-- In the order the old keys were made. Cascades run in that order, and deleting a host relies on its
-- events (and their sign-ups) going before its seats: event_signups.clan_member_id is RESTRICT.
ALTER TABLE "event_presets" DROP CONSTRAINT "event_presets_clan_id_clans_id_fk", ADD CONSTRAINT "event_presets_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" DROP CONSTRAINT "events_clan_id_clans_id_fk", ADD CONSTRAINT "events_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback" DROP CONSTRAINT "feedback_clan_id_clans_id_fk", ADD CONSTRAINT "feedback_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tile_library" DROP CONSTRAINT "tile_library_clan_id_clans_id_fk", ADD CONSTRAINT "tile_library_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settings" DROP CONSTRAINT "settings_clan_id_clans_id_fk", ADD CONSTRAINT "settings_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clan_staff" DROP CONSTRAINT "clan_staff_clan_id_clans_id_fk", ADD CONSTRAINT "clan_staff_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clan_memberships" DROP CONSTRAINT "clan_memberships_clan_id_clans_id_fk", ADD CONSTRAINT "clan_memberships_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clan_audit_log" DROP CONSTRAINT "clan_audit_log_clan_id_clans_id_fk", ADD CONSTRAINT "clan_audit_log_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_act_as" DROP CONSTRAINT "platform_act_as_clan_id_fkey", ADD CONSTRAINT "platform_act_as_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clan_join_requests" DROP CONSTRAINT "clan_join_requests_clan_id_fkey", ADD CONSTRAINT "clan_join_requests_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_invites" DROP CONSTRAINT "event_invites_clan_id_fkey", ADD CONSTRAINT "event_invites_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teams" DROP CONSTRAINT "teams_clan_id_fkey", ADD CONSTRAINT "teams_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_clan_emission" DROP CONSTRAINT "account_clan_emission_clan_id_fkey", ADD CONSTRAINT "account_clan_emission_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_cohosts" DROP CONSTRAINT "event_cohosts_clan_id_fkey", ADD CONSTRAINT "event_cohosts_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coffer_entries" DROP CONSTRAINT "coffer_entries_clan_id_fkey", ADD CONSTRAINT "coffer_entries_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "error_events" DROP CONSTRAINT "error_events_clan_id_clans_id_fk", ADD CONSTRAINT "error_events_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "character_reports" DROP CONSTRAINT "character_reports_clan_id_fkey", ADD CONSTRAINT "character_reports_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" DROP CONSTRAINT "events_event_guild_clan_id_fkey", ADD CONSTRAINT "events_event_guild_clan_id_hosts_id_fk" FOREIGN KEY ("event_guild_clan_id") REFERENCES "public"."hosts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_discord_resources" DROP CONSTRAINT "team_discord_resources_clan_id_fkey", ADD CONSTRAINT "team_discord_resources_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "analytics_events" DROP CONSTRAINT "analytics_events_clan_id_fkey", ADD CONSTRAINT "analytics_events_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retired_clan_slugs" DROP CONSTRAINT "retired_clan_slugs_clan_id_fkey", ADD CONSTRAINT "retired_clan_slugs_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discord_broadcasts" DROP CONSTRAINT "discord_broadcasts_clan_id_fkey", ADD CONSTRAINT "discord_broadcasts_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tile_suggestions" DROP CONSTRAINT "tile_suggestions_clan_id_fkey", ADD CONSTRAINT "tile_suggestions_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guest_presence" DROP CONSTRAINT "guest_presence_clan_id_fkey", ADD CONSTRAINT "guest_presence_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clan_twitch_channels" DROP CONSTRAINT "clan_twitch_channels_clan_id_fkey", ADD CONSTRAINT "clan_twitch_channels_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clan_kick_channels" DROP CONSTRAINT "clan_kick_channels_clan_id_fkey", ADD CONSTRAINT "clan_kick_channels_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clan_youtube_channels" DROP CONSTRAINT "clan_youtube_channels_clan_id_fkey", ADD CONSTRAINT "clan_youtube_channels_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stream_highlights" DROP CONSTRAINT "stream_highlights_clan_id_fkey", ADD CONSTRAINT "stream_highlights_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_profiles" DROP CONSTRAINT "space_profiles_clan_id_fkey", ADD CONSTRAINT "space_profiles_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_panels" DROP CONSTRAINT "space_panels_clan_id_fkey", ADD CONSTRAINT "space_panels_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_schedule_slots" DROP CONSTRAINT "space_schedule_slots_clan_id_fkey", ADD CONSTRAINT "space_schedule_slots_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promo_reports" DROP CONSTRAINT "promo_reports_clan_id_fkey", ADD CONSTRAINT "promo_reports_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unmatched_purchases" DROP CONSTRAINT "unmatched_purchases_ref_clan_id_clans_id_fk", ADD CONSTRAINT "unmatched_purchases_ref_clan_id_hosts_id_fk" FOREIGN KEY ("ref_clan_id") REFERENCES "public"."hosts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unmatched_purchases" DROP CONSTRAINT "unmatched_purchases_attached_clan_id_clans_id_fk", ADD CONSTRAINT "unmatched_purchases_attached_clan_id_hosts_id_fk" FOREIGN KEY ("attached_clan_id") REFERENCES "public"."hosts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clan_ownership_transfers" DROP CONSTRAINT "clan_ownership_transfers_clan_id_clans_id_fk", ADD CONSTRAINT "clan_ownership_transfers_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "owner_trials" DROP CONSTRAINT "owner_trials_clan_id_clans_id_fk", ADD CONSTRAINT "owner_trials_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accounts" DROP CONSTRAINT "accounts_discord_id_linked_clan_id_clans_id_fk", ADD CONSTRAINT "accounts_discord_id_linked_clan_id_hosts_id_fk" FOREIGN KEY ("discord_id_linked_clan_id") REFERENCES "public"."hosts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "practice_boards" DROP CONSTRAINT "practice_boards_clan_id_fkey", ADD CONSTRAINT "practice_boards_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clips" DROP CONSTRAINT "clips_clan_id_fkey", ADD CONSTRAINT "clips_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_access_log" DROP CONSTRAINT "staff_access_log_clan_id_fkey", ADD CONSTRAINT "staff_access_log_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_handovers" DROP CONSTRAINT "space_handovers_clan_id_clans_id_fk", ADD CONSTRAINT "space_handovers_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "replay_streams" DROP CONSTRAINT "replay_streams_clan_id_fkey", ADD CONSTRAINT "replay_streams_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "replay_sessions" DROP CONSTRAINT "replay_sessions_clan_id_clans_id_fk", ADD CONSTRAINT "replay_sessions_clan_id_hosts_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."hosts"("id") ON DELETE set null ON UPDATE no action;
