-- Goals boards (lib/goalBoards): one hidden host per RS character, kind = 'goals'. Its boards belong
-- to whoever has that character verified, so the boards follow the character, not a login.
ALTER TABLE "clans" ADD COLUMN "goals_account_id" integer;--> statement-breakpoint
ALTER TABLE "clans" ADD CONSTRAINT "clans_goals_account_id_accounts_id_fk" FOREIGN KEY ("goals_account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "clans_goals_account_unique" ON "clans" USING btree ("goals_account_id") WHERE goals_account_id is not null;
--> statement-breakpoint
-- The board quick-add goals (lib/goals) land on: "My goals", made on first use. No foreign key (events
-- already point at clans); a deleted board just means the next quick-add makes a new one.
ALTER TABLE "clans" ADD COLUMN "goals_default_event_id" integer;
--> statement-breakpoint
-- A goals host's staff IS its character's owner, whichever code path moves the character (a claim,
-- a release, a report that reassigns it, an erasure, two logins merging). Kept here, in the
-- database, so no path can leave an old owner holding the boards: once the character is claimed its
-- owner (the lowest login on its person) is the host's one staff row; unclaimed, nobody is.
CREATE OR REPLACE FUNCTION anvil_sync_goals_staff(acct integer) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  host integer;
  owner_user integer;
BEGIN
  SELECT id INTO host FROM clans WHERE goals_account_id = acct AND kind = 'goals';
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
CREATE OR REPLACE FUNCTION anvil_goals_staff_on_account() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM anvil_sync_goals_staff(NEW.id);
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER accounts_goals_staff AFTER UPDATE OF player_id, claimed_at ON accounts
  FOR EACH ROW WHEN (OLD.player_id IS DISTINCT FROM NEW.player_id OR OLD.claimed_at IS DISTINCT FROM NEW.claimed_at)
  EXECUTE FUNCTION anvil_goals_staff_on_account();--> statement-breakpoint
CREATE OR REPLACE FUNCTION anvil_goals_staff_on_user() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  acct integer;
BEGIN
  FOR acct IN
    SELECT c.goals_account_id FROM clans c JOIN accounts a ON a.id = c.goals_account_id
    WHERE c.kind = 'goals' AND a.player_id IN (OLD.player_id, NEW.player_id)
  LOOP
    PERFORM anvil_sync_goals_staff(acct);
  END LOOP;
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER users_goals_staff AFTER UPDATE OF player_id ON users
  FOR EACH ROW WHEN (OLD.player_id IS DISTINCT FROM NEW.player_id)
  EXECUTE FUNCTION anvil_goals_staff_on_user();
