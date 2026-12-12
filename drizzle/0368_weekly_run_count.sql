-- A boss of the week on a run boss can count waves (or runs reaching a wave) instead of kills.
ALTER TABLE "weekly_competitions" ADD COLUMN "run_count" text;
