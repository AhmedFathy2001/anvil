-- "Can create events" on Staff & roles: a capability beside can_edit_tiles, off for everyone. Admins hold it anyway.
ALTER TABLE "clan_staff" ADD COLUMN IF NOT EXISTS "can_create_events" boolean DEFAULT false NOT NULL;
