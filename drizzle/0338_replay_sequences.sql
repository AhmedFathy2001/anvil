-- Replay studio sequences (lib/studio/sequence): a person's stitched run of segments from their own
-- scene replays, kept so they can come back and export it again. Private to their owner.
CREATE TABLE IF NOT EXISTS "replay_sequences" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
	"title" text DEFAULT '' NOT NULL,
	"aspect" text DEFAULT '16:9' NOT NULL,
	"segments" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "replay_sequences_user_idx" ON "replay_sequences" ("user_id", "updated_at");
