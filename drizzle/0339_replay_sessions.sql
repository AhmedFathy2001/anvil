-- Recorded play sessions (lib/replaySession): the plugin's "Record session" switch or a raid it
-- recorded on its own, sent as scene-replay chunks every 45 s. Private to their owner; deleted 90 days
-- after they started by the media-retention cron (clips cut from them are their own rows and stay).
CREATE TABLE IF NOT EXISTS "replay_sessions" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
	"account_id" integer NOT NULL REFERENCES "accounts"("id") ON DELETE CASCADE,
	"client_key" bigint NOT NULL,
	"raid" text,
	"started_at" timestamp with time zone NOT NULL,
	"last_ms" bigint NOT NULL,
	"chunks" integer DEFAULT 0 NOT NULL,
	"ticks" integer DEFAULT 0 NOT NULL,
	"bytes" integer DEFAULT 0 NOT NULL,
	"end_seq" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "replay_sessions_user_key_unique" ON "replay_sessions" ("user_id", "client_key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "replay_sessions_started_idx" ON "replay_sessions" ("started_at");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "replay_session_chunks" (
	"session_id" integer NOT NULL REFERENCES "replay_sessions"("id") ON DELETE CASCADE,
	"seq" integer NOT NULL,
	"from_ms" bigint NOT NULL,
	"to_ms" bigint NOT NULL,
	"ticks" integer NOT NULL,
	"bytes" integer NOT NULL,
	"data" bytea NOT NULL,
	"moments" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "replay_session_chunks_session_id_seq_pk" PRIMARY KEY ("session_id", "seq")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "replay_session_chunks_span_idx" ON "replay_session_chunks" ("session_id", "from_ms");
