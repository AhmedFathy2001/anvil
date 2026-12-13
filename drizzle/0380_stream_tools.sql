-- A streamer's tools on their own platform (lib/streamTools): the OBS overlay key and layers, the chat
-- commands per platform, the Twitch panel, and the running tally of the current live stream.
CREATE TABLE IF NOT EXISTS "stream_tools" (
  "user_id" integer PRIMARY KEY NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "overlay_key" text,
  "layers" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "twitch_bot" boolean DEFAULT false NOT NULL,
  "kick_bot" boolean DEFAULT false NOT NULL,
  "twitch_panel" boolean DEFAULT false NOT NULL,
  "stats" jsonb,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "stream_tools_overlay_key_unique" ON "stream_tools" USING btree ("overlay_key");
