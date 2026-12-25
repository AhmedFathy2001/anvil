-- Polls posted as Anvil's own Discord message with vote buttons. False: Discord's native poll, whose
-- counts only Discord can change (polls already open, and clans on their own bot).
ALTER TABLE "clan_polls" ADD COLUMN "discord_buttons" boolean DEFAULT false NOT NULL;
