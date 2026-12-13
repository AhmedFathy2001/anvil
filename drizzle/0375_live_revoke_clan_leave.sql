-- Live watch pages on the push socket (lib/push/liveRoom) hold a ticket the site signed after the stream's
-- gate; a clan stream's gate is "inside that clan". When someone leaves a clan, or is removed or banned from
-- it, or their seat's kind changes (member to guest), the push server is told which clan: every page on that clan's clan streams (but the streamer's) is
-- closed and asks the site again, so a departed member stops watching within moments, not at the socket's
-- end. Every writer of clan_memberships is covered (roster sync, removals, bans), not just the ones in code.
CREATE OR REPLACE FUNCTION anvil_live_clan_left() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  c integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    c := OLD.clan_id;
  ELSIF OLD.left_at IS NULL AND NEW.left_at IS NOT NULL THEN
    c := NEW.clan_id;
  ELSIF OLD.clan_id IS DISTINCT FROM NEW.clan_id OR OLD.kind IS DISTINCT FROM NEW.kind THEN
    -- Moved, or member to guest (and back): whether they are inside is asked again either way.
    c := OLD.clan_id;
  END IF;
  IF c IS NOT NULL THEN
    -- Written compact, exactly as lib/push/liveWire liveRevokePayload (json_build_object adds spaces).
    PERFORM pg_notify('anvil_push', '{"k":"live-revoke","c":' || c || '}');
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS anvil_live_clan_left ON clan_memberships;
--> statement-breakpoint
CREATE TRIGGER anvil_live_clan_left AFTER UPDATE OR DELETE ON clan_memberships FOR EACH ROW EXECUTE FUNCTION anvil_live_clan_left();
