-- Anvil Reel's Live tab (lib/reelBrowse): what a live stream is doing, as the map regions the streamer's
-- Reel reported with its batches, each with its tick time ([[region, atMs], ...], the last few changes).
-- Read back only as of the stream's delay (lib/reelBrowseRules trailAt), so it never runs ahead of the picture.
ALTER TABLE "replay_streams" ADD COLUMN IF NOT EXISTS "activity_trail" jsonb;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "replay_streams_public_live_idx" ON "replay_streams" ("started_at") WHERE ended_at is null and visibility = 'public';
