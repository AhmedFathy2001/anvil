ALTER TABLE "clips" ADD COLUMN IF NOT EXISTS "archive_webhook_id" text;
--> statement-breakpoint
ALTER TABLE "clips" ADD COLUMN IF NOT EXISTS "archive_channel_id" text;
--> statement-breakpoint
ALTER TABLE "clips" ADD COLUMN IF NOT EXISTS "archive_message_id" text;
--> statement-breakpoint
ALTER TABLE "clips" ADD COLUMN IF NOT EXISTS "archive_attachment_id" text;
--> statement-breakpoint
ALTER TABLE "clips" ADD COLUMN IF NOT EXISTS "archive_filename" text;
--> statement-breakpoint
ALTER TABLE "clips" ADD COLUMN IF NOT EXISTS "archive_tries" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "clips" ADD COLUMN IF NOT EXISTS "archive_tried_at" timestamp with time zone;
