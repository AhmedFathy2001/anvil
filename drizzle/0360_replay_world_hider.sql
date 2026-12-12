-- World Hider as a recording's chunks or a live stream's batches last said (lib/replay3d/privacy scrubPrivate):
-- a chunk or batch that doesn't carry the plugin settings is scrubbed by it; null (not yet seen) scrubs world numbers.
ALTER TABLE "replay_sessions" ADD COLUMN IF NOT EXISTS "world_hider" boolean;--> statement-breakpoint
ALTER TABLE "replay_streams" ADD COLUMN IF NOT EXISTS "world_hider" boolean;
