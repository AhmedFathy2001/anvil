-- player_event_facts.user_id held the PERSON's id (players.id) instead of their login (users.id), so a
-- result could sit on a stranger's career. Point each row at the login of the person who holds the seat
-- (the oldest one when they have several), and at nobody where that person has no login.
UPDATE "player_event_facts" f
SET "user_id" = (
  SELECT min(u."id")
  FROM "clan_memberships" m
  JOIN "accounts" a ON a."id" = m."account_id"
  JOIN "users" u ON u."player_id" = a."player_id"
  WHERE m."id" = f."clan_member_id"
)
WHERE f."user_id" IS NOT NULL OR f."clan_member_id" IS NOT NULL;
