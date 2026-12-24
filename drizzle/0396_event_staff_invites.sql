-- One-use links that hand a single board job to a helper from outside the clan (lib/eventStaffInvites).
CREATE TABLE IF NOT EXISTS "event_staff_invites" (
  "id" serial PRIMARY KEY NOT NULL,
  "token" text NOT NULL,
  "event_id" integer NOT NULL REFERENCES "events"("id") ON DELETE CASCADE,
  "role" text NOT NULL,
  "expires_at" text NOT NULL,
  "used_at" text,
  "used_by_user_id" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "revoked_at" text,
  "created_by_user_id" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" text NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "event_staff_invites_token_unique" ON "event_staff_invites" ("token");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "event_staff_invites_event_idx" ON "event_staff_invites" ("event_id");
