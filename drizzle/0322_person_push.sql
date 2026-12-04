-- A change to one PERSON's standing now reaches their plugin at once: the hub sends {"t":"me"} down
-- their open sockets (no reconnect: what the socket hears is unchanged), and the plugin reads its
-- config again, re-ticketing itself only if its board or team turned out to move. Before, only seat
-- changes reached a plugin (0217, which does re-ticket); everything else waited for a config poll.
--
-- Payload {"k":"person","p":[user ids]} on 'anvil_push' (push/server parsePeople, hub tellPeople). Fired by:
--   clan_memberships  joined, left, kind/event changed (NOT the roster sync's last_seen/rank bumps)
--   clan_staff        a clan role or capability granted, changed or removed
--   event_signups     a sign-up made, accepted/rejected/withdrawn, team request changed, removed
--   clan_event_signups the same for clan calendar events
--   users             a character link changing (player_id)
CREATE OR REPLACE FUNCTION anvil_push_person() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  r record;
  people integer[];
BEGIN
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  IF TG_TABLE_NAME = 'clan_memberships' THEN
    SELECT array_agg(u.id) INTO people FROM accounts a JOIN users u ON u.player_id = a.player_id WHERE a.id = r.account_id;
  ELSIF TG_TABLE_NAME = 'event_signups' THEN
    -- Nested, not AND: PL/pgSQL may read r.user_id on a row without one, and that raises.
    IF r.user_id IS NOT NULL THEN
      people := ARRAY[r.user_id];
    ELSE
      -- Made on someone's behalf: the seat's people.
      SELECT array_agg(u.id) INTO people FROM clan_memberships m JOIN accounts a ON a.id = m.account_id
        JOIN users u ON u.player_id = a.player_id WHERE m.id = r.clan_member_id;
    END IF;
  ELSIF TG_TABLE_NAME = 'users' THEN
    people := ARRAY[r.id];
  ELSE
    people := ARRAY[r.user_id];
  END IF;
  IF people IS NOT NULL AND array_length(people, 1) > 0 THEN
    PERFORM pg_notify('anvil_push', json_build_object('k', 'person', 'p', people)::text);
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS anvil_push_person_ins_del ON clan_memberships;
--> statement-breakpoint
CREATE TRIGGER anvil_push_person_ins_del AFTER INSERT OR DELETE ON clan_memberships
  FOR EACH ROW EXECUTE FUNCTION anvil_push_person();
--> statement-breakpoint
DROP TRIGGER IF EXISTS anvil_push_person_upd ON clan_memberships;
--> statement-breakpoint
CREATE TRIGGER anvil_push_person_upd AFTER UPDATE ON clan_memberships
  FOR EACH ROW WHEN (OLD.kind IS DISTINCT FROM NEW.kind OR OLD.left_at IS DISTINCT FROM NEW.left_at
    OR OLD.event_id IS DISTINCT FROM NEW.event_id OR OLD.clan_id IS DISTINCT FROM NEW.clan_id
    OR OLD.account_id IS DISTINCT FROM NEW.account_id)
  EXECUTE FUNCTION anvil_push_person();
--> statement-breakpoint
DROP TRIGGER IF EXISTS anvil_push_person ON clan_staff;
--> statement-breakpoint
CREATE TRIGGER anvil_push_person AFTER INSERT OR UPDATE OR DELETE ON clan_staff
  FOR EACH ROW EXECUTE FUNCTION anvil_push_person();
--> statement-breakpoint
DROP TRIGGER IF EXISTS anvil_push_person_ins_del ON event_signups;
--> statement-breakpoint
CREATE TRIGGER anvil_push_person_ins_del AFTER INSERT OR DELETE ON event_signups
  FOR EACH ROW EXECUTE FUNCTION anvil_push_person();
--> statement-breakpoint
DROP TRIGGER IF EXISTS anvil_push_person_upd ON event_signups;
--> statement-breakpoint
CREATE TRIGGER anvil_push_person_upd AFTER UPDATE ON event_signups
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status OR OLD.requested_team_id IS DISTINCT FROM NEW.requested_team_id)
  EXECUTE FUNCTION anvil_push_person();
--> statement-breakpoint
DROP TRIGGER IF EXISTS anvil_push_person_ins_del ON clan_event_signups;
--> statement-breakpoint
CREATE TRIGGER anvil_push_person_ins_del AFTER INSERT OR DELETE ON clan_event_signups
  FOR EACH ROW EXECUTE FUNCTION anvil_push_person();
--> statement-breakpoint
DROP TRIGGER IF EXISTS anvil_push_person_upd ON clan_event_signups;
--> statement-breakpoint
CREATE TRIGGER anvil_push_person_upd AFTER UPDATE ON clan_event_signups
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION anvil_push_person();
--> statement-breakpoint
DROP TRIGGER IF EXISTS anvil_push_person_upd ON users;
--> statement-breakpoint
CREATE TRIGGER anvil_push_person_upd AFTER UPDATE ON users
  FOR EACH ROW WHEN (OLD.player_id IS DISTINCT FROM NEW.player_id)
  EXECUTE FUNCTION anvil_push_person();
