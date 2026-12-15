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
