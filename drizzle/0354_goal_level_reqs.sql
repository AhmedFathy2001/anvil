-- Goals boards: level requirements shown under a goal (lib/goalLevelReqs). Display only.
ALTER TABLE "tiles" ADD COLUMN IF NOT EXISTS "goal_reqs" text;
