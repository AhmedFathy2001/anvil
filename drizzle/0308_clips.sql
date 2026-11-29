-- OBS clips (lib/clipRules): the site picks the moments, hands the plugin a one-use upload token, and
-- keeps only the Discord reference once posted. The video itself is never stored. Additive.
CREATE TABLE IF NOT EXISTS "clips" (
  "id" serial PRIMARY KEY NOT NULL,
  "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "account_id" integer NOT NULL REFERENCES "accounts"("id") ON DELETE cascade,
  "clan_id" integer REFERENCES "clans"("id") ON DELETE set null,
  "token_hash" text,
  "moments" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "save_at" timestamp with time zone NOT NULL,
  "status" text DEFAULT 'pending' NOT NULL,
  "dest_kind" text,
  "dest_ref" text,
  "webhook_id" text,
  "channel_id" text,
  "message_id" text,
  "filename" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "posted_at" timestamp with time zone,
  CONSTRAINT "clips_token_hash_unique" UNIQUE("token_hash")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "clips_account_save_idx" ON "clips" USING btree ("account_id","save_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "clips_user_posted_idx" ON "clips" USING btree ("user_id","posted_at");
