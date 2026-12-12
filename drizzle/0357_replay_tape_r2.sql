-- Recorded session tape moves to the private clips bucket (lib/replayTape): a chunk keeps its row
-- (seq, span, ticks, bytes, moments) and names its object in data_key; `data` empties once it is
-- moved (scripts/replay-tape-to-r2.mjs for the rows from before). Every chunk holds one or the other.
ALTER TABLE "replay_session_chunks" ADD COLUMN IF NOT EXISTS "data_key" text;--> statement-breakpoint
ALTER TABLE "replay_session_chunks" ALTER COLUMN "data" DROP NOT NULL;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "replay_session_chunks" ADD CONSTRAINT "replay_session_chunks_tape_held" CHECK ("data" IS NOT NULL OR "data_key" IS NOT NULL);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
