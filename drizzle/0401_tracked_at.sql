-- When somebody first looked this name up while it was not on Anvil (lib/trackedNames): the stats
-- sweep reads it from then on. Null: nobody asked, or it was already on Anvil.
ALTER TABLE "accounts" ADD COLUMN "tracked_at" text;
--> statement-breakpoint
CREATE INDEX "accounts_tracked_idx" ON "accounts" ("tracked_at") WHERE "tracked_at" IS NOT NULL;
