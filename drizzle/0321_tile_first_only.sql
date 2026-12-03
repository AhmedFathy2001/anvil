-- "First to finish" (tile editor, How it's won): only the first team to finish a tile scores it; the
-- completion gate refuses every later team. Per tile, beside the event-wide rules.lockout. 0 = every
-- team that finishes it gets it (the default, as before).
ALTER TABLE "tiles" ADD COLUMN IF NOT EXISTS "first_only" integer DEFAULT 0 NOT NULL;
