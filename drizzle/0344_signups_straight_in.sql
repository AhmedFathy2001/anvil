-- "Straight in" (lib/joinFlow): a sign-up on this board is approved the moment it is made, with no
-- staff OK, exactly as a team's invite link already does. Off (the default) keeps every sign-up
-- waiting for staff, as before.
ALTER TABLE "events" ADD COLUMN IF NOT EXISTS "signups_auto_approve" boolean DEFAULT false NOT NULL;
