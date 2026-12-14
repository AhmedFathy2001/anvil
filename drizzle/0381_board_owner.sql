-- Board ownership (lib/boardOwner): the person who runs one board. Defaults to whoever made it; a
-- board made before this has none, and the clan's owner stands in. The clan's owner can always take
-- a board over. `owner_only` is the fairness switch: when on, staff who don't run this board (they
-- may be playing on it) see it as members do, with no Manage, Edit or hidden tiles.
ALTER TABLE "events" ADD COLUMN IF NOT EXISTS "owner_user_id" integer REFERENCES "users"("id") ON DELETE set null;
--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN IF NOT EXISTS "owner_only" boolean DEFAULT false NOT NULL;
