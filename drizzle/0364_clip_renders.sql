-- Replay videos (lib/clipRenders): an MP4 drawn on the render worker from a clip's scene replay, kept in
-- the private clips bucket beside (never instead of) the member's OBS clip. One row per clip: the job
-- while it waits or renders, then the stored video. Counted in its owner's clip storage, deleted with
-- the clip's video, the clip, or the account. `post_via` on the clip says which video its Discord post
-- carries: 'obs' (the member's own, as before) or 'render' (no OBS clip came: the embed posted first,
-- the replay video attached by an edit once drawn).
CREATE TABLE IF NOT EXISTS "clip_renders" (
  "id" serial PRIMARY KEY NOT NULL,
  "clip_id" integer NOT NULL REFERENCES "clips"("id") ON DELETE cascade,
  "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "status" text DEFAULT 'queued' NOT NULL,
  "reason" text NOT NULL,
  "priority" integer DEFAULT 1 NOT NULL,
  "from_ms" integer NOT NULL,
  "to_ms" integer NOT NULL,
  "width" integer NOT NULL,
  "height" integer NOT NULL,
  "attempts" integer DEFAULT 0 NOT NULL,
  "claim_hash" text,
  "claimed_at" timestamp with time zone,
  "finished_at" timestamp with time zone,
  "error" text,
  "video_key" text,
  "poster_key" text,
  "video_bytes" bigint,
  "render_ms" integer,
  "attached_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "clip_renders_clip_id_unique" UNIQUE("clip_id")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "clip_renders_queue_idx" ON "clip_renders" ("status","priority","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "clip_renders_user_idx" ON "clip_renders" ("user_id");--> statement-breakpoint
ALTER TABLE "clips" ADD COLUMN IF NOT EXISTS "post_via" text;
