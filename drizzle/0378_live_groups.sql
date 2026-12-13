-- Group view (lib/liveGroup): streamers watched as one scene, a raid team or both sides of a clan vs clan.
-- Explicit only: the owner asks, each member accepts. A member's stream is their newest running one.
CREATE TABLE IF NOT EXISTS "replay_stream_groups" (
	"id" serial PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"owner_user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE cascade,
	"kind" text DEFAULT 'raid' NOT NULL,
	"title" text NOT NULL,
	"event_id" integer REFERENCES "events"("id") ON DELETE set null,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "replay_stream_groups_key_unique" ON "replay_stream_groups" ("key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "replay_stream_groups_owner_idx" ON "replay_stream_groups" ("owner_user_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "replay_stream_group_members" (
	"group_id" integer NOT NULL REFERENCES "replay_stream_groups"("id") ON DELETE cascade,
	"user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE cascade,
	"side" smallint DEFAULT 0 NOT NULL,
	"invited_by" integer REFERENCES "users"("id") ON DELETE set null,
	"accepted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "replay_stream_group_members_group_id_user_id_pk" PRIMARY KEY("group_id","user_id")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "replay_stream_group_members_user_idx" ON "replay_stream_group_members" ("user_id");
