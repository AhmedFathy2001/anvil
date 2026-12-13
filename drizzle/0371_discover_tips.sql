-- Discover tips in the plugin panel (lib/discover): staff's edits of the built-in tips, and each
-- person's tips switch, hidden tips, "Next tip" shift and last after-a-moment nudge.
CREATE TABLE IF NOT EXISTS "discover_tips" (
  "key" text PRIMARY KEY NOT NULL,
  "title" text NOT NULL,
  "body" text NOT NULL,
  "how" text DEFAULT '' NOT NULL,
  "enabled" boolean NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_by_user_id" integer REFERENCES "users"("id") ON DELETE set null
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "discover_prefs" (
  "user_id" integer PRIMARY KEY NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "off" boolean DEFAULT false NOT NULL,
  "hidden" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "shift" integer DEFAULT 0 NOT NULL,
  "last_nudge_at" timestamp with time zone,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
