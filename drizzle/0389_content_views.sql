-- Views of watch pages (lib/contentViews): one row per viewer per item per day, and each item's total.
-- No addresses are stored: an anonymous viewer is a hash under a salt that changes daily.
CREATE TABLE IF NOT EXISTS "content_views" (
	"kind" text NOT NULL,
	"item_id" integer NOT NULL,
	"day" text NOT NULL,
	"viewer" text NOT NULL,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "content_views_kind_item_id_day_viewer_pk" PRIMARY KEY("kind","item_id","day","viewer")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "content_views_day_idx" ON "content_views" USING btree ("kind","day","item_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "content_view_totals" (
	"kind" text NOT NULL,
	"item_id" integer NOT NULL,
	"views" integer DEFAULT 0 NOT NULL,
	"last_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "content_view_totals_kind_item_id_pk" PRIMARY KEY("kind","item_id")
);
