-- When this character was first seen playing on a Hardcore World. Null: it plays the main game, which
-- is also where a character goes when it transfers out after a death (lib/hardcoreHome).
ALTER TABLE "accounts" ADD COLUMN "hardcore_worlds_at" text;
