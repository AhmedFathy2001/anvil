-- Goal boards shown on Anvil (lib/goalListing): who turned it on, null = not shown. Off for every board
-- there is, since nobody has been asked. Additive.
ALTER TABLE "events" ADD COLUMN IF NOT EXISTS "goal_listed_by" integer REFERENCES "users"("id") ON DELETE SET NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "events_goal_listed_idx" ON "events" ("goal_listed_by") WHERE "goal_listed_by" IS NOT NULL;
