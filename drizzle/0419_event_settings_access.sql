-- "Can change event settings": every event (a tick on a clan's staff row), or one event (event_editors.role = 'settings',
-- which needs no column), or a co-host's staff on the event they co-host. Off for everyone until given.
ALTER TABLE "clan_staff" ADD COLUMN IF NOT EXISTS "can_edit_settings" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "event_cohosts" ADD COLUMN IF NOT EXISTS "staff_can_edit_settings" boolean DEFAULT false NOT NULL;
