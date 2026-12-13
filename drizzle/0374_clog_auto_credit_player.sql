-- Automatic collection-log unlock credits (lib/clogTileCredit) were filed with the player but not as
-- their credit, so a tile's contributors listed them as "Unattributed". Credit each to its player.
UPDATE "submissions"
SET "credit_player_id" = "player_id"
WHERE "credit_player_id" IS NULL
  AND "player_id" IS NOT NULL
  AND "source" = 'plugin'
  AND "note" LIKE '[Auto] New collection log slot: %';
