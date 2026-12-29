-- The default tiers now carry the in-game names (lib/tileFilter DEFAULT_TIER_BANDS). A tier bonus or a mission
-- ramp is saved by tier key, so a clan with one, and no tiers of its own, keeps the old five: no score moves.
INSERT INTO "settings" ("clan_id", "key", "value")
SELECT DISTINCT e."clan_id", 'tier_bands', '[{"key":"troll","label":"Troll","min":0},{"key":"easy","label":"Easy","min":11},{"key":"medium","label":"Medium","min":100},{"key":"hard","label":"Hard","min":350},{"key":"ultra","label":"Ultra","min":700}]'
FROM "events" e
WHERE e."clan_id" IS NOT NULL AND (e."rules" LIKE '%"tierBonus"%' OR e."rules" ~ '"tierRamp":\s*\[\s*\{')
ON CONFLICT DO NOTHING;
