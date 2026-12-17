-- Recordings uploaded from a file (lib/replayFileImport): a recording Anvil Reel kept on the player's PC, uploaded
-- by hand on /replays. 'file' once any chunk of it came from a file (a file is easy to edit, so it never counts as
-- proof anywhere); null: everything came from the recorder itself.
ALTER TABLE "replay_sessions" ADD COLUMN IF NOT EXISTS "source" text;
--> statement-breakpoint
-- A clip cut from such a recording carries the same mark (lib/replaySession cutSession): never proof either.
ALTER TABLE "clip_replays" ADD COLUMN IF NOT EXISTS "source" text;
