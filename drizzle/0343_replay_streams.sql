-- Live streams of scene replay (lib/liveStream): the plugin's "Go live", watched on /live/<key>
-- behind the streamer's delay. The stream row stays as a record; its batches are a short ring
-- (the delay plus a join window), pruned as new ones come and by the media-retention cron.
CREATE TABLE IF NOT EXISTS "replay_streams" (
	"id" serial PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
	"account_id" integer NOT NULL REFERENCES "accounts"("id") ON DELETE CASCADE,
	"clan_id" integer REFERENCES "clans"("id") ON DELETE SET NULL,
	"client_key" bigint NOT NULL,
	"visibility" text NOT NULL,
	"delay_ms" integer NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"first_ms" bigint NOT NULL,
	"last_ms" bigint NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"peak_viewers" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "replay_streams_key_unique" ON "replay_streams" ("key");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "replay_streams_user_client_unique" ON "replay_streams" ("user_id", "client_key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "replay_streams_live_idx" ON "replay_streams" ("ended_at", "last_seen_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "replay_streams_account_idx" ON "replay_streams" ("account_id", "started_at");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "replay_stream_batches" (
	"stream_id" integer NOT NULL REFERENCES "replay_streams"("id") ON DELETE CASCADE,
	"seq" integer NOT NULL,
	"from_ms" bigint NOT NULL,
	"to_ms" bigint NOT NULL,
	"key" boolean DEFAULT false NOT NULL,
	"bytes" integer NOT NULL,
	"data" bytea NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "replay_stream_batches_stream_id_seq_pk" PRIMARY KEY ("stream_id", "seq")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "replay_stream_batches_span_idx" ON "replay_stream_batches" ("stream_id", "from_ms");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "replay_stream_viewers" (
	"stream_id" integer NOT NULL REFERENCES "replay_streams"("id") ON DELETE CASCADE,
	"viewer" text NOT NULL,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "replay_stream_viewers_stream_id_viewer_pk" PRIMARY KEY ("stream_id", "viewer")
);
