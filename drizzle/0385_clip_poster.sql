-- A clip's poster (lib/clipPoster): one frame of the game view Anvil Reel took at the moment, kept in the private
-- clips bucket and counted in its owner's clip storage. A clip with no OBS video posts to Discord with it and a
-- "Watch replay" link; poster_sent_at marks the message carrying it (posted with it, or edited in after).
ALTER TABLE "clip_replays" ADD COLUMN IF NOT EXISTS "poster_key" text;
--> statement-breakpoint
ALTER TABLE "clip_replays" ADD COLUMN IF NOT EXISTS "poster_bytes" integer;
--> statement-breakpoint
ALTER TABLE "clip_replays" ADD COLUMN IF NOT EXISTS "poster_sent_at" timestamp with time zone;
