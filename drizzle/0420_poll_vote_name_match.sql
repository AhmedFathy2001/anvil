-- A Discord vote from a login nobody has linked, matched by its server name to a clan character that has no
-- login either: that character's player. Null when it matched nobody, and for everyone else's votes.
ALTER TABLE "clan_poll_votes" ADD COLUMN IF NOT EXISTS "matched_player_id" integer REFERENCES "players"("id") ON DELETE SET NULL;
