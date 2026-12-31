-- What an event server already had when an event picked it (never renamed or deleted by Anvil), and what
-- Anvil let the teams into there, so it can be taken back.
ALTER TABLE "events" ADD COLUMN IF NOT EXISTS "event_guild_kept" text;--> statement-breakpoint
-- The team role Anvil gave a player who didn't have it before. Null: they had it, or it goes with the role.
ALTER TABLE "event_discord_members" ADD COLUMN IF NOT EXISTS "granted_role_id" text;
