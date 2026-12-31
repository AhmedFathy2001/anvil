-- Discord ids an event server already had when an event picked them: never renamed or deleted by Anvil.
ALTER TABLE "events" ADD COLUMN IF NOT EXISTS "event_guild_kept" text;
