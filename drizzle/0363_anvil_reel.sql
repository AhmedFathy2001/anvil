-- Anvil Reel: a second RuneLite plugin for the scene recorder, live, OBS clips and stream privacy.
-- Each plugin sign-in is for one plugin (lib/pluginClient), and one occurrence reported by both plugins
-- is kept once (lib/eventClaims).
ALTER TABLE "plugin_links" ADD COLUMN IF NOT EXISTS "client" text DEFAULT 'anvil' NOT NULL;--> statement-breakpoint
ALTER TABLE "plugin_device_codes" ADD COLUMN IF NOT EXISTS "client" text DEFAULT 'anvil' NOT NULL;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "plugin_event_claims" (
  "id" serial PRIMARY KEY NOT NULL,
  "account_id" integer NOT NULL REFERENCES "accounts"("id") ON DELETE cascade,
  "client" text NOT NULL,
  "kind" text NOT NULL,
  "subject" text NOT NULL,
  "client_key" text NOT NULL,
  "at" timestamp with time zone NOT NULL,
  "matched" boolean DEFAULT false NOT NULL,
  "dup_of" integer,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "plugin_event_claims_lookup_idx" ON "plugin_event_claims" ("account_id", "kind", "subject", "at");
