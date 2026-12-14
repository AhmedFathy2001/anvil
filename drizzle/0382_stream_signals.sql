-- Co-stream signals (lib/liveGroupRules signalMatch): the party and instance hashes a live stream's tape
-- carried (`grp`, Anvil Reel), with the first and last game time each was seen. Two streams sharing one at
-- overlapping times get a one-click "Join group with X"; grouping still needs both to say yes. Never shown to
-- viewers; goes with the stream (and with the person).
CREATE TABLE IF NOT EXISTS "replay_stream_signals" (
  "stream_id" integer NOT NULL REFERENCES "replay_streams"("id") ON DELETE cascade,
  "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "kind" text NOT NULL,
  "hash" text NOT NULL,
  "first_ms" bigint NOT NULL,
  "last_ms" bigint NOT NULL,
  CONSTRAINT "replay_stream_signals_stream_id_kind_hash_pk" PRIMARY KEY ("stream_id", "kind", "hash")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "replay_stream_signals_hash_idx" ON "replay_stream_signals" ("kind", "hash");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "replay_stream_signals_user_idx" ON "replay_stream_signals" ("user_id");
