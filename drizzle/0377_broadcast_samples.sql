-- Event broadcast mode (lib/broadcast): a held leaderboard's samples. Each time a broadcast page sees a
-- streaming entrant's count change it notes the value and when it was seen, so the board shows the count
-- as it stood the stream's delay ago and never runs ahead of the picture. Kept a few minutes.
CREATE TABLE IF NOT EXISTS "broadcast_samples" (
  "id" serial PRIMARY KEY NOT NULL,
  "scope" text NOT NULL,
  "account_id" integer NOT NULL REFERENCES "accounts"("id") ON DELETE cascade,
  "value" bigint NOT NULL,
  "seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "broadcast_samples_scope_idx" ON "broadcast_samples" ("scope", "account_id", "seen_at");
