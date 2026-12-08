-- Scene replays: a clip's moment as the game's own data (actor poses, animations, hits, projectiles
-- per tick), uploaded by the plugin under a one-use token and drawn by the site. Gzipped JSON, a few
-- KB to tens of KB each; no video anywhere.
CREATE TABLE IF NOT EXISTS "clip_replays" (
	"clip_id" integer PRIMARY KEY NOT NULL REFERENCES "clips"("id") ON DELETE CASCADE,
	"token_hash" text NOT NULL UNIQUE,
	"data" bytea,
	"bytes" integer,
	"ticks" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"uploaded_at" timestamp with time zone
);
