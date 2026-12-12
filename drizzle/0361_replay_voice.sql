-- Voice for replays and live streams (lib/voice): the streamer's mic and PC audio as separate tracks,
-- each stored as segment objects in the private bucket (never mixed), their placing clock, live mute
-- ranges, per-person choices (the one-time PC audio warning, the PC switch, the public mute, staff's
-- block) and viewers' reports. Tracks outlive nothing: a session or clip going sets its link null and
-- the daily sweep removes the track with its objects.
CREATE TABLE IF NOT EXISTS "replay_audio_tracks" (
  "id" serial PRIMARY KEY NOT NULL,
  "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "session_id" integer REFERENCES "replay_sessions"("id") ON DELETE set null,
  "clip_id" integer REFERENCES "clips"("id") ON DELETE set null,
  "kind" text NOT NULL,
  "label" text NOT NULL,
  "codec" text NOT NULL,
  "channels" integer DEFAULT 1 NOT NULL,
  "first_ms" bigint,
  "last_ms" bigint,
  "bytes" integer DEFAULT 0 NOT NULL,
  "segments" integer DEFAULT 0 NOT NULL,
  "mutes" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "staff_muted_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "replay_audio_tracks_session_idx" ON "replay_audio_tracks" ("session_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "replay_audio_tracks_clip_idx" ON "replay_audio_tracks" ("clip_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "replay_audio_tracks_user_idx" ON "replay_audio_tracks" ("user_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "replay_audio_segments" (
  "track_id" integer NOT NULL REFERENCES "replay_audio_tracks"("id") ON DELETE cascade,
  "seq" integer NOT NULL,
  "from_ms" bigint NOT NULL,
  "to_ms" bigint NOT NULL,
  "bytes" integer NOT NULL,
  "object_key" text NOT NULL,
  "clock" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "replay_audio_segments_track_id_seq_pk" PRIMARY KEY("track_id","seq")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "replay_audio_segments_span_idx" ON "replay_audio_segments" ("track_id","from_ms");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "replay_voice_prefs" (
  "user_id" integer PRIMARY KEY NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "pc_ack_at" timestamp with time zone,
  "pc_on" boolean DEFAULT false NOT NULL,
  "mute_pc_public" boolean DEFAULT true NOT NULL,
  "staff_blocked_at" timestamp with time zone,
  "staff_blocked_by" integer REFERENCES "users"("id") ON DELETE set null,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "replay_audio_reports" (
  "id" serial PRIMARY KEY NOT NULL,
  "reporter_id" integer REFERENCES "users"("id") ON DELETE set null,
  "owner_id" integer REFERENCES "users"("id") ON DELETE cascade,
  "track_id" integer REFERENCES "replay_audio_tracks"("id") ON DELETE set null,
  "stream_id" integer REFERENCES "replay_streams"("id") ON DELETE set null,
  "kind" text NOT NULL,
  "at_ms" bigint,
  "reason" text NOT NULL,
  "note" text,
  "outcome" text,
  "handled_by" integer REFERENCES "users"("id") ON DELETE set null,
  "handled_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "replay_audio_reports_open_idx" ON "replay_audio_reports" ("handled_at","created_at");
--> statement-breakpoint
-- A studio sequence keeps its per-track sound settings (volume, mute, silenced stretches per track).
ALTER TABLE "replay_sequences" ADD COLUMN IF NOT EXISTS "audio" jsonb DEFAULT '{}'::jsonb NOT NULL;
