-- The v2 tape container (lib/reelTape): what a chunk names instead of carrying. Info box images are
-- stored once for everybody (replay_images; the PNG in the private clips bucket at replays/img/<hash>.png,
-- re-encoded by the site; user_id is who first sent it, for the daily cap); RuneLite plugin settings once
-- a user (replay_settings, the value itself here). replay_asset_wants: what the site asked a recorder to
-- upload, the only uploads it takes. The daily retention sweep removes what no tape has named for longer
-- than a session is kept.
CREATE TABLE IF NOT EXISTS "replay_images" (
  "hash" text PRIMARY KEY NOT NULL,
  "user_id" integer REFERENCES "users"("id") ON DELETE set null,
  "bytes" integer NOT NULL,
  "kept" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_seen_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "replay_images_user_idx" ON "replay_images" ("user_id", "created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "replay_images_seen_idx" ON "replay_images" ("last_seen_at");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "replay_settings" (
  "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "hash" text NOT NULL,
  "value" bytea NOT NULL,
  "world_hider" boolean,
  "bytes" integer NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "replay_settings_pk" PRIMARY KEY ("user_id", "hash")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "replay_settings_seen_idx" ON "replay_settings" ("last_seen_at");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "replay_asset_wants" (
  "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "kind" text NOT NULL,
  "hash" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "replay_asset_wants_pk" PRIMARY KEY ("user_id", "kind", "hash")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "replay_asset_wants_created_idx" ON "replay_asset_wants" ("created_at");
