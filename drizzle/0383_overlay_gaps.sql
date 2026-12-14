-- Overlays seen but not drawn (lib/overlayGaps): RuneLite overlays a recording showed drawn (`ov`, Anvil Reel)
-- that the site doesn't redraw yet. Each recording keeps its own list (the recorder's note), and one purely
-- aggregate table counts people and recordings per overlay, with no user id, for staff to pick the next redraw.
ALTER TABLE "replay_sessions" ADD COLUMN IF NOT EXISTS "overlays_missing" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "replay_streams" ADD COLUMN IF NOT EXISTS "overlays_missing" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "replay_overlay_gaps" (
  "overlay" text PRIMARY KEY NOT NULL,
  "users" integer DEFAULT 0 NOT NULL,
  "recordings" integer DEFAULT 0 NOT NULL,
  "last_seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
