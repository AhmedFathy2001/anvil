-- The plugin request queue (/replays/plugins, lib/pluginRequests): requests are feedback rows of kind
-- 'plugin' (no clan, no sender), voted on with feedback_votes. Seeded with the plugins people asked
-- for first. Re-running adds nothing (each is skipped when a request of that name exists).
INSERT INTO "feedback" ("clan_id", "kind", "subject", "body", "status", "page_url")
SELECT NULL, 'plugin', v.subject, v.body, 'open', '/replays/plugins'
FROM (VALUES
  ('NPC Indicators', 'The highlighted tiles, outlines and names it draws on the NPCs I picked.'),
  ('Tile Packs', 'The marked tiles from the tile packs I use, in the same colours.'),
  ('ToA QoL', 'Its Tombs of Amascut helpers: the puzzle solutions, path markers and room overlays.'),
  ('CoX helpers (Vanguards, crabs)', 'The Chambers of Xeric helpers: Vanguard health, crab colours and room overlays.'),
  ('XP drop to hit', 'The hit it shows on each xp drop, so the damage I dealt reads in the replay.'),
  ('Prayer indicators', 'The prayer overlays: which prayer to use and the flick timing it shows.'),
  ('Chat fade', 'The chatbox fading the way it does in my client.'),
  ('World hider', 'Keep my world hidden in replays and streams, as the plugin does in game.'),
  ('Projectile remapper', 'Projectiles drawn the way the remapper changes them for me.'),
  ('Item charges', 'The charges it shows on my items, like on my weapon or jewellery.')
) AS v(subject, body)
WHERE NOT EXISTS (SELECT 1 FROM "feedback" f WHERE f."kind" = 'plugin' AND lower(f."subject") = lower(v.subject));
