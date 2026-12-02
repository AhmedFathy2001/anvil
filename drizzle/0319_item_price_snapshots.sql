-- One market price snapshot per UTC day (lib/priceSnapshots): gear-budget tiles judge a run on the
-- prices as they stood when the tile opened. Additive.
CREATE TABLE IF NOT EXISTS "item_price_snapshots" (
  "day" text PRIMARY KEY NOT NULL,
  "taken_at" timestamp with time zone DEFAULT now() NOT NULL,
  "prices" jsonb NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_price_snapshots_taken_idx" ON "item_price_snapshots" USING btree ("taken_at");
