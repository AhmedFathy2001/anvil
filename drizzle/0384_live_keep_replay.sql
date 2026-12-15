-- "Keep a replay" saves the live stream itself (lib/liveKeep): while the switch is on, the stream's batches are
-- written as chunks of a recording of the streamer's own (replay_sessions, client_key = the stream's id), so the
-- player, studio, clips, sharing and deletion work unchanged. The stream keeps where saving got to.
ALTER TABLE "replay_streams" ADD COLUMN IF NOT EXISTS "keep_session_id" integer;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "replay_streams" ADD CONSTRAINT "replay_streams_keep_session_id_replay_sessions_id_fk" FOREIGN KEY ("keep_session_id") REFERENCES "public"."replay_sessions"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
ALTER TABLE "replay_streams" ADD COLUMN IF NOT EXISTS "keep_seq" integer DEFAULT -1 NOT NULL;
--> statement-breakpoint
ALTER TABLE "replay_streams" ADD COLUMN IF NOT EXISTS "keep_chunks" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "replay_streams" ADD COLUMN IF NOT EXISTS "keep_stop" text;
--> statement-breakpoint
ALTER TABLE "replay_streams" ADD COLUMN IF NOT EXISTS "keep_ended_at" timestamp with time zone;
--> statement-breakpoint
-- The recording's copy of a kept stream's batch (lib/liveKeep): made by the recording rules from what Reel sent,
-- not the viewers' copy; only while the stream is kept, gone once saved (or with the ring).
ALTER TABLE "replay_stream_batches" ADD COLUMN IF NOT EXISTS "rec" bytea;
--> statement-breakpoint
-- A Reel recording that joined a kept stream's recording (one recording, not two): its plugin start time.
ALTER TABLE "replay_sessions" ADD COLUMN IF NOT EXISTS "reel_key" bigint;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "replay_sessions_reel_key_idx" ON "replay_sessions" USING btree ("user_id","reel_key") WHERE reel_key is not null;
--> statement-breakpoint
-- Titles the owner gives a stream and a recording (lib/replayTitleRules).
ALTER TABLE "replay_sessions" ADD COLUMN IF NOT EXISTS "title" text;
--> statement-breakpoint
ALTER TABLE "replay_streams" ADD COLUMN IF NOT EXISTS "title" text;
--> statement-breakpoint
-- What a kept stream saved (lib/liveKeep): its first and last tick, the stretch its recording is shared for.
ALTER TABLE "replay_streams" ADD COLUMN IF NOT EXISTS "keep_from_ms" bigint;
--> statement-breakpoint
ALTER TABLE "replay_streams" ADD COLUMN IF NOT EXISTS "keep_to_ms" bigint;
--> statement-breakpoint
-- A recording a stream shared (lib/recordingAccess): anyone but its owner reads only this stretch. Null: all of it.
ALTER TABLE "replay_sessions" ADD COLUMN IF NOT EXISTS "share_from_ms" bigint;
--> statement-breakpoint
ALTER TABLE "replay_sessions" ADD COLUMN IF NOT EXISTS "share_to_ms" bigint;
