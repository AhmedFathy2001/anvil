-- The live viewer (lib/liveClips, lib/streamChat): a viewer's "Clip this" keeps a stretch of a live
-- stream as the streamer's clip, credited to the viewer who cut it (clipped_by), with its own short
-- address (share_code) and its stream's visibility; and a chat per stream, with the streamer's bans.
ALTER TABLE "clips" ADD COLUMN IF NOT EXISTS "clipped_by" integer REFERENCES "users"("id") ON DELETE set null;--> statement-breakpoint
ALTER TABLE "clips" ADD COLUMN IF NOT EXISTS "stream_id" integer REFERENCES "replay_streams"("id") ON DELETE set null;--> statement-breakpoint
ALTER TABLE "clips" ADD COLUMN IF NOT EXISTS "share_code" text;--> statement-breakpoint
ALTER TABLE "clips" ADD COLUMN IF NOT EXISTS "visibility" text;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "clips_share_code_unique" ON "clips" ("share_code") WHERE share_code is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "clips_clipped_by_idx" ON "clips" ("clipped_by","created_at") WHERE clipped_by is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "clips_stream_idx" ON "clips" ("stream_id","created_at") WHERE stream_id is not null;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "replay_stream_chat" (
  "id" serial PRIMARY KEY NOT NULL,
  "stream_id" integer NOT NULL REFERENCES "replay_streams"("id") ON DELETE cascade,
  "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "name" text NOT NULL,
  "body" text NOT NULL,
  "from_mod" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone,
  "deleted_by" integer REFERENCES "users"("id") ON DELETE set null
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "replay_stream_chat_stream_idx" ON "replay_stream_chat" ("stream_id","id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "replay_stream_chat_bans" (
  "streamer_id" integer NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "kind" text DEFAULT 'ban' NOT NULL,
  "until" timestamp with time zone,
  "by_user_id" integer REFERENCES "users"("id") ON DELETE set null,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "replay_stream_chat_bans_pk" PRIMARY KEY ("streamer_id","user_id")
);
