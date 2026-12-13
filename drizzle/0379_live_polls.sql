-- Polls in a live stream's chat (lib/livePolls): the streamer or one of their mods asks a question with 2 to 5
-- answers; signed-in viewers who may chat vote once, by the rail's card or "!N" in the chat. Plain votes only.
CREATE TABLE IF NOT EXISTS "live_polls" (
	"id" serial PRIMARY KEY NOT NULL,
	"stream_id" integer NOT NULL REFERENCES "replay_streams"("id") ON DELETE cascade,
	"streamer_id" integer NOT NULL REFERENCES "users"("id") ON DELETE cascade,
	"created_by" integer REFERENCES "users"("id") ON DELETE set null,
	"question" text NOT NULL,
	"answers" jsonb NOT NULL,
	"overlay" boolean DEFAULT false NOT NULL,
	"ends_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"closed_by" integer REFERENCES "users"("id") ON DELETE set null,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "live_polls_stream_idx" ON "live_polls" ("stream_id","id");--> statement-breakpoint
-- One open poll per stream: a timed poll is closed (closed_at = ends_at) before the next one starts.
CREATE UNIQUE INDEX IF NOT EXISTS "live_polls_one_open" ON "live_polls" ("stream_id") WHERE closed_at is null;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "live_poll_votes" (
	"poll_id" integer NOT NULL REFERENCES "live_polls"("id") ON DELETE cascade,
	"user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE cascade,
	"answer" smallint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "live_poll_votes_poll_id_user_id_pk" PRIMARY KEY("poll_id","user_id")
);
