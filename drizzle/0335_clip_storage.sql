-- OBS clip videos kept in our own object storage (R2), with a storage quota per person
-- (lib/clipStorageRules). The site's copy is the one its pages play; Discord posting is unchanged.
ALTER TABLE "clips" ADD COLUMN IF NOT EXISTS "video_key" text;--> statement-breakpoint
ALTER TABLE "clips" ADD COLUMN IF NOT EXISTS "poster_key" text;--> statement-breakpoint
ALTER TABLE "clips" ADD COLUMN IF NOT EXISTS "video_bytes" bigint;--> statement-breakpoint
ALTER TABLE "clips" ADD COLUMN IF NOT EXISTS "video_stored_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "clips" ADD COLUMN IF NOT EXISTS "video_expired_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "clips_user_video_idx" ON "clips" ("user_id") WHERE "video_key" is not null;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "clip_storage_state" (
	"user_id" integer PRIMARY KEY NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
	"over_since" timestamp with time zone,
	"notified_pct" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
